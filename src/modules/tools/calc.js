'use strict';

// A small recursive-descent calculator. Input is never passed to eval.
function calculate(input) {
  const source = String(input).replace(/[×x]/gi, '*').replace(/÷/g, '/').replace(/[\s,_]/g, '');
  if (!source || source.length > 200) throw new RangeError('Give a sum up to 200 characters.');
  let at = 0;
  const bad = () => new RangeError('I can only do numbers with + - * / ^ % and brackets.');
  const take = (char) => (source[at] === char ? (at += 1, true) : false);

  function sum() {
    let value = product();
    for (;;) {
      if (take('+')) value += product();
      else if (take('-')) value -= product();
      else return value;
    }
  }
  function product() {
    let value = signed();
    for (;;) {
      if (take('*')) value *= signed();
      else if (take('/')) value /= signed();
      else return value;
    }
  }
  function signed() {
    if (take('-')) return -signed();
    if (take('+')) return signed();
    const value = atom();
    return take('^') ? value ** signed() : value;
  }
  function atom() {
    let value;
    if (take('(')) {
      value = sum();
      if (!take(')')) throw bad();
    } else {
      const number = /^(\d+(\.\d*)?|\.\d+)/.exec(source.slice(at));
      if (!number) throw bad();
      at += number[0].length;
      value = Number(number[0]);
    }
    while (take('%')) value /= 100; // 200*15% = 30
    return value;
  }

  const result = sum();
  if (at !== source.length) throw bad();
  if (!Number.isFinite(result)) throw new RangeError('That has no finite answer.');
  return Number(result.toPrecision(12));
}

module.exports = { calculate };
