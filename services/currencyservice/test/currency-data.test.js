const test = require('node:test');
const assert = require('node:assert');
const rates = require('../data/currency_conversion.json');

test('EUR is the base currency with rate 1.0', () => {
  assert.strictEqual(Number(rates.EUR), 1.0);
});

test('all currency rates are positive numbers', () => {
  for (const [code, rate] of Object.entries(rates)) {
    assert.ok(Number(rate) > 0, `${code} has invalid rate: ${rate}`);
  }
});
