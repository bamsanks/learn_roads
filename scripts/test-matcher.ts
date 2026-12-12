import { evaluateLocateAnswer, evaluateTypedAnswer } from '../src/engine/matcher';

const cases: Array<[string, string, boolean]> = [
  ['Whiteladies Road', 'Whiteladies Road', false],
  ['whiteladies rd', 'Whiteladies Road', false],
  ['Whiteladies', 'Whiteladies Road', false],
  ['Whiteladies', 'Whiteladies Road', true],
  ['Whitladies Road', 'Whiteladies Road', false],
  ['Whiteladies Street', 'Whiteladies Road', false],
  ['St Marks Road', "Saint Mark's Road", false],
  ['St Michaels Hill', "St Michael's Hill", false],
  ['Park St', 'Park Street', false],
  ['Suspension Bridge', 'Clifton Suspension Bridge', false],
  ['Gloucester', 'Gloucester Road', false],
  ['Totally Wrong', 'Whiteladies Road', false],
];

console.log('--- Typed Matching Tests ---');
for (const [inp, target, strict] of cases) {
  const r = evaluateTypedAnswer(inp, target, strict);
  console.log(
    `${inp.padEnd(20)} | ${target.padEnd(25)} | ${strict ? 'strict' : 'lenient'} => ${r.grade.padEnd(7)} ${String(r.score).padStart(3)}% (${r.feedback})`
  );
}

console.log('\n--- Locate Distance Tests ---');
for (const d of [12, 55, 140, 420]) {
  const r = evaluateLocateAnswer(d);
  console.log(`${String(d).padStart(4)}m => ${r.grade.padEnd(7)} ${String(r.score).padStart(3)}% (${r.feedback})`);
}
