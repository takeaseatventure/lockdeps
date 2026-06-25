"use strict";

// Test edge cases for lockdeps
const { analyzeLockfile, formatReport } = require('./lib/index.js');

// Test 1: Empty lockfile
console.log('--- Test: Empty lockfile ---');
try {
  const result = analyzeLockfile({ lockfileVersion: 3, packages: { "": {} } });
  console.log('Total packages:', result.totalPackages);
  console.log('Duplicates:', Object.keys(result.duplicates).length);
} catch(e) {
  console.log('Error:', e.message);
}

// Test 2: Lockfile with only scoped packages
console.log('\n--- Test: Scoped packages ---');
try {
  const result = analyzeLockfile({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { "@types/node": "^20.0.0", "@babel/core": "^7.0.0" } },
      "node_modules/@types/node": { version: "20.10.0", license: "MIT" },
      "node_modules/@babel/core": { version: "7.23.0", license: "MIT", dependencies: { "@babel/parser": "^7.23.0" } },
      "node_modules/@babel/parser": { version: "7.23.0", license: "MIT" }
    }
  });
  console.log('Total packages:', result.totalPackages);
  console.log('Direct deps:', result.rootDependencies.dependencies);
  console.log('Duplicates:', Object.keys(result.duplicates).length);
  console.log('Weight of @babel/core:', result.weightMap.map['@babel/core']);
} catch(e) {
  console.log('Error:', e.message);
}

// Test 3: v1 lockfile (legacy format)
console.log('\n--- Test: v1 lockfile ---');
try {
  const result = analyzeLockfile({
    lockfileVersion: 1,
    dependencies: {
      "lodash": { version: "4.17.21", license: "MIT" },
      "express": { 
        version: "4.18.2", license: "MIT",
        requires: { "body-parser": "*" },
        dependencies: {
          "body-parser": { version: "1.20.0", license: "MIT" }
        }
      }
    }
  });
  console.log('Total packages:', result.totalPackages);
  console.log('Has express:', !!result.packages['express@4.18.2']);
  console.log('Has body-parser:', !!result.packages['body-parser@1.20.0']);
} catch(e) {
  console.log('Error:', e.message);
}

// Test 4: No-color output
console.log('\n--- Test: No-color report ---');
try {
  const result = analyzeLockfile({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { "lodash": "^4.0.0" }, devDependencies: {} },
      "node_modules/lodash": { version: "4.17.21", license: "MIT" }
    }
  });
  const report = formatReport(result, { color: false });
  console.log(report.includes('\x1b') ? 'FAIL: contains ANSI codes' : 'PASS: no ANSI codes');
} catch(e) {
  console.log('Error:', e.message);
}

// Test 5: JSON output parseable
console.log('\n--- Test: JSON output ---');
try {
  const result = analyzeLockfile({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { "lodash": "^4.0.0" }, devDependencies: {} },
      "node_modules/lodash": { version: "4.17.21", license: "MIT" }
    }
  });
  const report = formatReport(result, { format: 'json' });
  const parsed = JSON.parse(report);
  console.log('PASS: JSON parseable, totalPackages =', parsed.totalPackages);
} catch(e) {
  console.log('Error:', e.message);
}

console.log('\n--- All edge case tests complete ---');
