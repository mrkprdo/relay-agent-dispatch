import assert from "node:assert/strict"
import test from "node:test"
import {
  createApiToken,
  injectClientToken,
  isAllowedFetchSite,
  isAllowedOrigin,
  isAuthorizedToken,
  isLoopbackHostHeader,
  parseAllowedHosts,
  parseAllowedOrigins,
  parseCookies,
  RELAY_TOKEN_COOKIE,
  RELAY_TOKEN_HEADER,
  relayCookie,
  requestAuthToken,
} from "./security"

test("createApiToken uses the configured token or generates a long random token", () => {
  assert.equal(createApiToken({ RELAY_API_TOKEN: " configured " }), "configured")
  const first = createApiToken({})
  const second = createApiToken({})
  assert.match(first, /^[0-9a-f]{48}$/)
  assert.notEqual(first, second)
})

test("isLoopbackHostHeader accepts loopback names and rejects foreign hosts", () => {
  assert.equal(isLoopbackHostHeader("127.0.0.1:4310"), true)
  assert.equal(isLoopbackHostHeader("localhost:4310"), true)
  assert.equal(isLoopbackHostHeader("[::1]:4310"), true)
  assert.equal(isLoopbackHostHeader("evil.example:4310"), false)
  assert.equal(isLoopbackHostHeader("127.0.0.1.evil.example"), false)
  assert.equal(isLoopbackHostHeader(undefined), false)
  assert.equal(isLoopbackHostHeader("relay.local:4310", ["relay.local"]), true)
})

test("isAllowedOrigin accepts same-origin and configured dev origins", () => {
  assert.equal(isAllowedOrigin(undefined, "127.0.0.1:4310"), true)
  assert.equal(isAllowedOrigin("http://127.0.0.1:4310", "127.0.0.1:4310"), true)
  assert.equal(isAllowedOrigin("http://localhost:4311", "127.0.0.1:4310", ["http://localhost:4311"]), true)
  assert.equal(isAllowedOrigin("https://evil.example", "127.0.0.1:4310", ["http://localhost:4311"]), false)
  assert.equal(isAllowedOrigin("not a url", "127.0.0.1:4310"), false)
  assert.equal(isAllowedOrigin("http://127.0.0.1:4310", undefined), false)
})

test("isAllowedFetchSite allows same-origin and absent values only", () => {
  assert.equal(isAllowedFetchSite(undefined), true)
  assert.equal(isAllowedFetchSite("same-origin"), true)
  assert.equal(isAllowedFetchSite("none"), true)
  assert.equal(isAllowedFetchSite("cross-site"), false)
  assert.equal(isAllowedFetchSite("same-site"), false)
})

test("parseCookies and requestAuthToken read headers and cookies safely", () => {
  assert.deepEqual(parseCookies("a=1; relay_token=abc; b=x=y"), {
    a: "1",
    relay_token: "abc",
    b: "x=y",
  })
  assert.deepEqual(parseCookies(undefined), {})
  assert.equal(requestAuthToken({ [RELAY_TOKEN_HEADER]: "header-token" }), "header-token")
  assert.equal(
    requestAuthToken({ cookie: `${RELAY_TOKEN_COOKIE}=cookie-token` }),
    "cookie-token",
  )
  assert.equal(requestAuthToken({}), null)
})

test("isAuthorizedToken uses a constant-time comparison", () => {
  assert.equal(isAuthorizedToken({ [RELAY_TOKEN_HEADER]: "secret" }, "secret"), true)
  assert.equal(isAuthorizedToken({ [RELAY_TOKEN_HEADER]: "secreT" }, "secret"), false)
  assert.equal(isAuthorizedToken({ [RELAY_TOKEN_HEADER]: "short" }, "secret"), false)
  assert.equal(isAuthorizedToken({}, "secret"), false)
  assert.equal(isAuthorizedToken({ [RELAY_TOKEN_HEADER]: "secret" }, ""), false)
})

test("client token injection and cookie formatting produce safe bootstrap data", () => {
  const html = "<html><head><title>Relay</title></head><body></body></html>"
  const injected = injectClientToken(html, "token-123")
  assert.match(injected, /<meta name="relay-api-token" content="token-123" \/>/)
  assert.equal(injectClientToken(injected, "token-123"), injected)
  assert.equal(relayCookie("token-123"), "relay_token=token-123; HttpOnly; SameSite=Strict; Path=/")
})

test("allowed host and origin parsers trim and drop empty entries", () => {
  assert.deepEqual(parseAllowedHosts(" relay.local , , other.local "), ["relay.local", "other.local"])
  assert.deepEqual(parseAllowedOrigins(" http://localhost:4311 , "), ["http://localhost:4311"])
  assert.deepEqual(parseAllowedHosts(undefined), [])
  assert.deepEqual(parseAllowedOrigins(undefined), [])
})
