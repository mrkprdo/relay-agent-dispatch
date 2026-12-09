import assert from "node:assert/strict"
import test from "node:test"
import { isTelegramToken } from "./telegram"

const suffix30 = "A".repeat(30)
const validToken = `123456789:AAHfakefakefakefakefakefakefakefake`

test("accepts well-formed BotFather tokens", () => {
  assert.equal(isTelegramToken(validToken), true)
  assert.equal(isTelegramToken(`12345:${suffix30}`), true)
  assert.equal(isTelegramToken(`1234567890:${"Ab1_-".repeat(6)}`), true)
  assert.equal(isTelegramToken(`987654321:${"a".repeat(35)}`), true)
})

test("trims surrounding whitespace before validating", () => {
  assert.equal(isTelegramToken(`  ${validToken}  `), true)
  assert.equal(isTelegramToken(`\n\t${validToken}\r\n`), true)
  assert.equal(isTelegramToken(` ${validToken} extra`), false)
})

test("rejects ids that are too short or not numeric", () => {
  assert.equal(isTelegramToken(`1234:${suffix30}`), false)
  assert.equal(isTelegramToken(`:${suffix30}`), false)
  assert.equal(isTelegramToken(`1234a:${suffix30}`), false)
  assert.equal(isTelegramToken(`abcde:${suffix30}`), false)
  assert.equal(isTelegramToken(suffix30), false)
  assert.equal(isTelegramToken(`12345${suffix30}`), false)
})

test("rejects secrets that are too short", () => {
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}`), false)
  assert.equal(isTelegramToken(`12345:`), false)
  assert.equal(isTelegramToken("12345"), false)
})

test("rejects secrets containing characters outside the token charset", () => {
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}.`), false)
  assert.equal(isTelegramToken(`12345:${"A".repeat(15)} ${"A".repeat(14)}`), false)
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}/`), false)
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}@`), false)
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}:`), false)
  assert.equal(isTelegramToken(`12345:${"A".repeat(29)}+`), false)
})

test("accepts dash and underscore in the secret", () => {
  assert.equal(isTelegramToken(`12345:${"-_".repeat(15)}`), true)
  assert.equal(isTelegramToken(`12345:${"_".repeat(30)}`), true)
  assert.equal(isTelegramToken(`12345:${"-".repeat(30)}`), true)
})

test("rejects empty, null, undefined, and non-string runtime values", () => {
  assert.equal(isTelegramToken(""), false)
  assert.equal(isTelegramToken("   "), false)
  assert.equal(isTelegramToken(null), false)
  assert.equal(isTelegramToken(undefined), false)
  assert.equal(isTelegramToken(123456789 as unknown as string), false)
  assert.equal(isTelegramToken(true as unknown as string), false)
  assert.equal(isTelegramToken({} as unknown as string), false)
  assert.equal(isTelegramToken([] as unknown as string), false)
})
