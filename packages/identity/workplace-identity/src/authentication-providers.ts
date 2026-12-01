/** Enterprise authentication protocols validate assertions before association with a local member. */
import { randomBytes, createHash } from 'node:crypto'
import * as oidc from 'openid-client'
import { importSPKI, jwtVerify } from 'jose'
import { SAML, ValidateInResponseTo } from '@node-saml/node-saml'
import { XMLParser } from 'fast-xml-parser'
import { Client, EqualityFilter, AndFilter, FilterParser } from 'ldapts'
import { z } from 'zod'
import type { AuthenticationSource } from './integration-state.ts'
import {
  IntegrationError,
  integrationEndpoint,
  integrationFetch,
  type IntegrationLimits,
} from './integration-security.ts'

/** A pending browser challenge is bound to one source revision and one browser cookie. */
export interface IdentityChallenge {
  state: string
  nonce: string
  verifier: string
  callback: string
  expires: number
}
/** Verified subject and claims are consumed only by the identity association owner. */
export interface VerifiedIdentity {
  subject: string
  attributes: Record<string, unknown>
  replay?: string
}
const object = z.record(z.string(), z.unknown())

/** Standards-based clients and their short-lived SAML request caches belong to this instance. */
export class AuthenticationProtocols {
  private readonly saml = new Map<string, SAML>()
  constructor(private readonly limits: IntegrationLimits) {}

  /** Resolve OIDC discovery without persisting returned endpoints automatically.
   * @param endpoint Exact discovery URL approved by the administrator.
   * @returns Required issuer and protocol endpoints after allowlist validation.
   */
  async discover(endpoint: string): Promise<{
    issuer: string
    authorizationEndpoint: string
    tokenEndpoint: string
    userinfoEndpoint: string
    jwksUri: string
  }> {
    const data = z
      .object({
        issuer: z.string(),
        authorization_endpoint: z.string(),
        token_endpoint: z.string(),
        userinfo_endpoint: z.string().optional(),
        jwks_uri: z.string(),
      })
      .parse(JSON.parse(await integrationFetch(endpoint, this.limits)))
    const result = {
      issuer: data.issuer,
      authorizationEndpoint: data.authorization_endpoint,
      tokenEndpoint: data.token_endpoint,
      userinfoEndpoint: data.userinfo_endpoint ?? '',
      jwksUri: data.jwks_uri,
    }
    for (const value of Object.values(result).filter(Boolean)) integrationEndpoint(value, this.limits)
    return result
  }
  private client(source: AuthenticationSource, secret: string): oidc.Configuration {
    for (const value of [
      source.issuer,
      source.authorizationEndpoint,
      source.tokenEndpoint,
      source.jwksUri,
      source.userinfoEndpoint,
    ].filter(Boolean))
      integrationEndpoint(value, this.limits)
    const metadata = {
      issuer: source.issuer,
      authorization_endpoint: source.authorizationEndpoint,
      token_endpoint: source.tokenEndpoint,
      jwks_uri: source.jwksUri,
      ...(source.userinfoEndpoint ? { userinfo_endpoint: source.userinfoEndpoint } : {}),
    }
    const auth =
      source.tokenAuth === 'basic'
        ? oidc.ClientSecretBasic(secret)
        : source.tokenAuth === 'post'
          ? oidc.ClientSecretPost(secret)
          : oidc.None()
    const client = new oidc.Configuration(
      metadata,
      source.clientId,
      {
        client_secret: secret,
        id_token_signed_response_alg: 'RS256',
        [oidc.clockTolerance]: source.clockSkewSeconds,
      },
      auth,
    )
    client.timeout = Math.max(1, Math.ceil(this.limits.timeoutMs / 1000))
    client[oidc.customFetch] = async (url, init) => {
      const body = init.body instanceof Uint8Array ? new Uint8Array(init.body).buffer : init.body
      return new Response(
        await integrationFetch(url, this.limits, {
          method: init.method,
          headers: init.headers,
          ...(body ? { body } : {}),
          ...(init.signal ? { signal: init.signal } : {}),
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    if (new URL(source.issuer).protocol === 'http:') {
      // oxlint-disable-next-line typescript/no-deprecated -- Explicitly allowlisted loopback identity fixtures use HTTP.
      oidc.allowInsecureRequests(client)
    }
    oidc.enableNonRepudiationChecks(client)
    return client
  }
  private samlClient(source: AuthenticationSource, callback: string): SAML {
    const key = `${source.id}:${source.revision}`
    let client = this.saml.get(key)
    if (!client) {
      integrationEndpoint(source.authorizationEndpoint, this.limits)
      client = new SAML({
        entryPoint: source.authorizationEndpoint,
        callbackUrl: callback,
        issuer: source.clientId,
        idpIssuer: source.issuer,
        audience: source.clientId,
        idpCert: source.publicKey,
        validateInResponseTo: ValidateInResponseTo.always,
        wantAssertionsSigned: true,
        wantAuthnResponseSigned: true,
        rejectReplayedAssertions: true,
        acceptedClockSkewMs: source.clockSkewSeconds * 1000,
        maxAssertionAgeMs: source.maxAgeSeconds * 1000,
        requestIdExpirationPeriodMs: this.limits.authTtlMs,
      })
      for (const old of this.saml.keys()) if (old.startsWith(source.id + ':')) this.saml.delete(old)
      this.saml.set(key, client)
    }
    return client
  }

  /** Start a browser authorization request with state and protocol-supported nonce and PKCE checks.
   * @param source Current enabled source.
   * @param secret Private client credential.
   * @param callback Exact private callback URL.
   * @returns Browser redirect and the pending challenge to retain server-side.
   */
  async begin(
    source: AuthenticationSource,
    secret: string,
    callback: string,
  ): Promise<{ location: string; challenge: IdentityChallenge }> {
    const challenge: IdentityChallenge = {
      state: randomBytes(24).toString('base64url'),
      nonce: oidc.randomNonce(),
      verifier: oidc.randomPKCECodeVerifier(),
      callback,
      expires: Date.now() + this.limits.authTtlMs,
    }
    if (source.provider === 'wecom') throw new IntegrationError('provider-unavailable', 503)
    if (source.provider === 'saml')
      return {
        location: await this.samlClient(source, callback).getAuthorizeUrlAsync(challenge.state, {}),
        challenge,
      }
    if (source.provider === 'cas') {
      const url = integrationEndpoint(source.authorizationEndpoint, this.limits),
        service = new URL(callback)
      service.searchParams.set('state', challenge.state)
      url.searchParams.set('service', service.href)
      return { location: url.href, challenge }
    }
    if (source.provider === 'jwt') {
      const url = integrationEndpoint(source.authorizationEndpoint, this.limits)
      for (const [name, value] of Object.entries({
        state: challenge.state,
        nonce: challenge.nonce,
        redirect_uri: callback,
        audience: source.clientId,
      }))
        url.searchParams.set(name, value)
      return { location: url.href, challenge }
    }
    if (source.provider === 'ldap' || source.provider === 'ad') throw new IntegrationError('password-form-required')
    const params = {
      scope: source.scope,
      response_type: 'code',
      redirect_uri: callback,
      client_id: source.clientId,
      state: challenge.state,
      nonce: challenge.nonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(challenge.verifier),
      code_challenge_method: 'S256',
    }
    if (source.provider === 'oidc' || source.provider === 'entra')
      return {
        location: oidc.buildAuthorizationUrl(this.client(source, secret), params).href,
        challenge,
      }
    const url = integrationEndpoint(source.authorizationEndpoint, this.limits)
    const parameters =
      source.provider === 'dingtalk'
        ? {
          scope: source.scope,
          response_type: 'code',
          redirect_uri: callback,
          client_id: source.clientId,
          state: challenge.state,
          prompt: 'consent',
          corpId: source.tenantId,
        }
        : params
    for (const [name, value] of Object.entries(parameters)) url.searchParams.set(name, value)
    return { location: url.href, challenge }
  }

  /** Validate an assertion against the pending browser challenge before returning any claims.
   * @param source Same enabled source revision that initiated the request.
   * @param secret Server-owned client credential.
   * @param challenge Consumed pending state and nonce.
   * @param params Callback query or form fields.
   * @returns Verified identity; invalid signatures, nonce, audience, issuer and expiration fail closed.
   */
  async finish(
    source: AuthenticationSource,
    secret: string,
    challenge: IdentityChallenge,
    params: URLSearchParams,
  ): Promise<VerifiedIdentity> {
    if (
      params.has('error') ||
      challenge.expires <= Date.now() ||
      (source.provider === 'saml' ? params.get('RelayState') : params.get('state')) !== challenge.state
    )
      throw new IntegrationError('authentication-rejected', 401)
    if (source.provider === 'jwt') {
      const key = await importSPKI(source.publicKey, 'RS256')
      const { payload } = await jwtVerify(params.get('token') ?? '', key, {
        algorithms: ['RS256'],
        issuer: source.issuer,
        audience: source.clientId,
        requiredClaims: ['sub', 'iat', 'exp', 'jti', 'nonce'],
        clockTolerance: source.clockSkewSeconds,
        maxTokenAge: source.maxAgeSeconds,
      })
      if (payload.nonce !== challenge.nonce || !payload.sub || !payload.jti)
        throw new IntegrationError('authentication-rejected', 401)
      return {
        subject: payload.sub,
        attributes: payload,
        replay: source.id + ':' + payload.jti,
      }
    }
    if (source.provider === 'saml') {
      const { profile, loggedOut } = await this.samlClient(source, challenge.callback).validatePostResponseAsync(
        Object.fromEntries(params),
      )
      if (!profile?.nameID || loggedOut) throw new IntegrationError('authentication-rejected', 401)
      const attributes = object.parse(JSON.parse(JSON.stringify(profile)))
      return {
        subject: profile.nameID,
        attributes: { ...attributes, sub: profile.nameID },
      }
    }
    if (source.provider === 'cas') {
      const endpoint = integrationEndpoint(source.tokenEndpoint, this.limits),
        service = new URL(challenge.callback),
        ticket = params.get('ticket')
      if (!ticket) throw new IntegrationError('authentication-rejected', 401)
      service.searchParams.set('state', challenge.state)
      endpoint.searchParams.set('service', service.href)
      endpoint.searchParams.set('ticket', ticket)
      const xml = await integrationFetch(endpoint.href, this.limits)
      if (/<!DOCTYPE|<!ENTITY/iu.test(xml)) throw new IntegrationError('authentication-rejected', 401)
      const parsed: unknown = new XMLParser({
        removeNSPrefix: true,
        processEntities: false,
      }).parse(xml)
      const result = z
        .object({
          serviceResponse: z.object({
            authenticationSuccess: z.object({
              user: z.string().min(1),
              attributes: object.optional(),
            }),
          }),
        })
        .parse(parsed).serviceResponse.authenticationSuccess
      return {
        subject: result.user,
        attributes: {
          ...result.attributes,
          sub: result.user,
          username: result.user,
        },
        replay: source.id + ':' + createHash('sha256').update(ticket).digest('hex'),
      }
    }
    if (source.provider === 'oidc' || source.provider === 'entra') {
      const client = this.client(source, secret),
        callback = new URL(challenge.callback)
      callback.search = params.toString()
      const tokens = await oidc.authorizationCodeGrant(client, callback, {
        expectedState: challenge.state,
        expectedNonce: challenge.nonce,
        pkceCodeVerifier: challenge.verifier,
        idTokenExpected: true,
      })
      const claims = tokens.claims()
      if (!claims?.sub) throw new IntegrationError('authentication-rejected', 401)
      const attributes = source.userinfoEndpoint
        ? await oidc.fetchUserInfo(client, tokens.access_token, claims.sub)
        : claims
      return {
        subject: claims.sub,
        attributes: { ...claims, ...attributes, sub: claims.sub },
      }
    }
    if (source.provider === 'wecom') throw new IntegrationError('provider-unavailable', 503)
    if (source.provider === 'feishu' || source.provider === 'dingtalk')
      return this.vendorIdentity(source, secret, challenge, params)
    const code = params.get('code')
    if (!code) throw new IntegrationError('authentication-rejected', 401)
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      redirect_uri: challenge.callback,
      client_id: source.clientId,
      code_verifier: challenge.verifier,
    })
    const headers: Record<string, string> = {
      'content-type': 'application/x-www-form-urlencoded',
    }
    if (source.tokenAuth === 'basic')
      headers.authorization =
        'Basic ' +
        Buffer.from(encodeURIComponent(source.clientId) + ':' + encodeURIComponent(secret)).toString('base64')
    if (source.tokenAuth === 'post') body.set('client_secret', secret)
    const token = z
      .object({
        access_token: z.string().min(1),
        token_type: z.string().optional(),
      })
      .parse(
        JSON.parse(
          await integrationFetch(source.tokenEndpoint, this.limits, {
            method: 'POST',
            headers,
            body,
          }),
        ),
      )
    if (token.token_type && token.token_type.toLowerCase() !== 'bearer')
      throw new IntegrationError('authentication-rejected', 401)
    const attributes = object.parse(
      JSON.parse(
        await integrationFetch(source.userinfoEndpoint, this.limits, {
          headers: { authorization: 'Bearer ' + token.access_token },
        }),
      ),
    )
    const subject = z
      .string()
      .min(1)
      .parse(attributes.sub ?? attributes.id ?? attributes.user_id)
    return { subject, attributes: { ...attributes, sub: subject } }
  }

  private async vendorIdentity(
    source: AuthenticationSource,
    secret: string,
    challenge: IdentityChallenge,
    params: URLSearchParams,
  ): Promise<VerifiedIdentity> {
    const ding = source.provider === 'dingtalk',
      code = params.get(ding ? 'authCode' : 'code')
    if (!code) throw new IntegrationError('authentication-rejected', 401)
    const tokenBody = ding
      ? {
        clientId: source.clientId,
        clientSecret: secret,
        code,
        grantType: 'authorization_code',
      }
      : {
        client_id: source.clientId,
        client_secret: secret,
        code,
        grant_type: 'authorization_code',
        redirect_uri: challenge.callback,
        code_verifier: challenge.verifier,
      }
    const token: unknown = JSON.parse(
      await integrationFetch(source.tokenEndpoint, this.limits, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(tokenBody),
      }),
    )
    let access: string
    if (ding) {
      const parsed = z.object({ accessToken: z.string().min(1), corpId: z.string().min(1) }).parse(token)
      if (parsed.corpId !== source.tenantId) throw new IntegrationError('authentication-rejected', 401)
      access = parsed.accessToken
    } else access = z.object({ code: z.literal(0), access_token: z.string().min(1) }).parse(token).access_token
    const response: unknown = JSON.parse(
      await integrationFetch(source.userinfoEndpoint, this.limits, {
        headers: {
          'content-type': 'application/json',
          ...(ding ? { 'x-acs-dingtalk-access-token': access } : { authorization: 'Bearer ' + access }),
        },
      }),
    )
    const attributes = ding
      ? object.parse(response)
      : z.object({ code: z.literal(0), data: object }).parse(response).data
    if (!ding && attributes.tenant_key !== source.tenantId) throw new IntegrationError('authentication-rejected', 401)
    const subject = z
      .string()
      .min(1)
      .max(2048)
      .parse(ding ? attributes.unionId : attributes.open_id)
    return {
      subject,
      attributes: {
        ...attributes,
        sub: subject,
        id: subject,
        name: ding ? attributes.nick : attributes.name,
        phone: attributes.mobile,
      },
      replay: source.id + ':code:' + createHash('sha256').update(code).digest('hex'),
    }
  }

  /** Bind LDAP credentials after a unique directory search, retaining TLS certificate verification.
   * @param source LDAP or AD source.
   * @param secret Search account password.
   * @param username Employee login name, escaped by the LDAP filter constructor.
   * @param password Employee password; empty values are rejected before bind.
   * @returns Verified entry attributes.
   */
  async password(
    source: AuthenticationSource,
    secret: string,
    username: string,
    password: string,
  ): Promise<VerifiedIdentity> {
    if (!['ldap', 'ad'].includes(source.provider) || !username || !password)
      throw new IntegrationError('authentication-rejected', 401)
    const url = new URL(source.authorizationEndpoint),
      origin = url.protocol + '//' + url.host
    if (
      !this.limits.allowedOrigins.includes(origin) ||
      (url.protocol !== 'ldaps:' &&
        !(url.protocol === 'ldap:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)))
    )
      throw new IntegrationError('endpoint-not-allowed', 403)
    const client = new Client({
      url: url.href,
      timeout: this.limits.timeoutMs,
      connectTimeout: this.limits.timeoutMs,
    })
    try {
      await client.bind(source.clientId, secret)
      const filter = new AndFilter({
        filters: [
          source.filter
            ? FilterParser.parseString(source.filter)
            : new EqualityFilter({
              attribute: 'objectClass',
              value: source.provider === 'ad' ? 'user' : 'person',
            }),
          new EqualityFilter({
            attribute: source.provider === 'ad' ? 'sAMAccountName' : 'uid',
            value: username,
          }),
        ],
      })
      const { searchEntries } = await client.search(source.baseDN, {
        scope: 'sub',
        filter,
        sizeLimit: 2,
      })
      const entry = searchEntries[0]
      if (searchEntries.length !== 1 || !entry) throw new IntegrationError('authentication-rejected', 401)
      await client.bind(entry.dn, password)
      const id =
        typeof entry.entryUUID === 'string'
          ? entry.entryUUID
          : Buffer.isBuffer(entry.objectGUID)
            ? entry.objectGUID.toString('hex')
            : entry.dn
      return {
        subject: id,
        attributes: {
          ...entry,
          sub: id,
          username,
          name: entry.cn,
          email: entry.mail,
          phone: entry.telephoneNumber,
        },
      }
    } finally {
      await client.unbind()
    }
  }
  /** Release protocol caches after active listener requests have drained. */
  clear(): void {
    this.saml.clear()
  }
}
