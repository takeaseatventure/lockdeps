'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const {
  analyzeLockfile,
  findDuplicates,
  computeWeight,
  summarizeLicenses,
  formatReport,
  packageNameFromPath,
  extractPackages,
  extractRootDeps,
} = require('../lib/index.js');

// ── Fixtures ──

const mockLockfileV3 = {
  name: "test-project",
  version: "1.0.0",
  lockfileVersion: 3,
  packages: {
    "": {
      name: "test-project",
      version: "1.0.0",
      dependencies: {
        "express": "^4.18.0",
        "lodash": "^4.17.0"
      },
      devDependencies: {
        "jest": "^29.0.0"
      }
    },
    "node_modules/express": {
      version: "4.18.2",
      resolved: "https://registry.npmjs.org/express/-/express-4.18.2.tgz",
      integrity: "sha512-abc123",
      license: "MIT",
      dependencies: {
        "body-parser": "1.20.0",
        "cookie": "0.5.0"
      }
    },
    "node_modules/body-parser": {
      version: "1.20.0",
      license: "MIT",
      dependencies: {
        "debug": "2.6.9"
      }
    },
    "node_modules/cookie": {
      version: "0.5.0",
      license: "MIT"
    },
    "node_modules/debug": {
      version: "2.6.9",
      license: "MIT"
    },
    "node_modules/debug": {
      version: "4.3.4",
      license: "MIT"
    },
    "node_modules/lodash": {
      version: "4.17.21",
      license: "MIT"
    },
    "node_modules/jest": {
      version: "29.0.0",
      license: "MIT",
      dependencies: {
        "debug": "4.3.4"
      }
    }
  }
};

const mockLockfileV1 = {
  name: "legacy-project",
  version: "1.0.0",
  lockfileVersion: 1,
  dependencies: {
    "express": {
      version: "4.18.2",
      resolved: "https://registry.npmjs.org/express/-/express-4.18.2.tgz",
      integrity: "sha512-abc",
      license: "MIT",
      requires: {
        "body-parser": "1.20.0"
      },
      dependencies: {
        "body-parser": {
          version: "1.20.0",
          license: "MIT"
        }
      }
    }
  }
};

// ── packageNameFromPath tests ──

test('packageNameFromPath: simple package', () => {
  assert.strictEqual(packageNameFromPath('node_modules/express'), 'express');
});

test('packageNameFromPath: scoped package', () => {
  assert.strictEqual(packageNameFromPath('node_modules/@scope/bar'), '@scope/bar');
});

test('packageNameFromPath: nested package (takes last)', () => {
  assert.strictEqual(packageNameFromPath('node_modules/foo/node_modules/bar'), 'bar');
});

test('packageNameFromPath: null/empty input', () => {
  assert.strictEqual(packageNameFromPath(''), null);
  assert.strictEqual(packageNameFromPath(null), null);
});

// ── extractPackages tests ──

test('extractPackages: v3 lockfile extracts all packages', () => {
  const pkgs = extractPackages(mockLockfileV3, 3);
  // Should have express, body-parser, cookie, debug (4.3.4), lodash, jest
  // Note: two debug entries means one overwrites — but we key by name@version
  assert.ok(pkgs['express@4.18.2'], 'express should be extracted');
  assert.ok(pkgs['lodash@4.17.21'], 'lodash should be extracted');
  assert.ok(pkgs['jest@29.0.0'], 'jest should be extracted');
  assert.ok(pkgs['body-parser@1.20.0'], 'body-parser should be extracted');
});

test('extractPackages: v1 lockfile flattens nested deps', () => {
  const pkgs = extractPackages(mockLockfileV1, 1);
  assert.ok(pkgs['express@4.18.2'], 'express should be extracted from v1');
  assert.ok(pkgs['body-parser@1.20.0'], 'body-parser should be extracted from v1');
});

test('extractPackages: skips root package (empty key)', () => {
  const pkgs = extractPackages(mockLockfileV3, 3);
  assert.ok(!pkgs['@1.0.0'], 'root package should not be in results');
  assert.ok(!pkgs['test-project@1.0.0'], 'root should be skipped');
});

// ── extractRootDeps tests ──

test('extractRootDeps: v3 returns correct deps', () => {
  const deps = extractRootDeps(mockLockfileV3, 3);
  assert.deepStrictEqual(deps.dependencies, ['express', 'lodash']);
  assert.deepStrictEqual(deps.devDependencies, ['jest']);
});

test('extractRootDeps: v1 returns from dependencies', () => {
  const deps = extractRootDeps(mockLockfileV1, 1);
  assert.deepStrictEqual(deps.dependencies, ['express']);
});

// ── findDuplicates tests ──

test('findDuplicates: finds packages at multiple versions', () => {
  // Create packages with debug at two versions
  const pkgs = {
    'debug@2.6.9': { name: 'debug', version: '2.6.9' },
    'debug@4.3.4': { name: 'debug', version: '4.3.4' },
    'lodash@4.17.21': { name: 'lodash', version: '4.17.21' },
  };
  const dups = findDuplicates(pkgs);
  assert.ok(dups['debug'], 'debug should be flagged as duplicate');
  assert.strictEqual(dups['debug'].versions.length, 2);
  assert.strictEqual(dups['debug'].count, 2);
  assert.ok(!dups['lodash'], 'lodash should not be flagged');
});

test('findDuplicates: returns empty when no duplicates', () => {
  const pkgs = {
    'lodash@4.17.21': { name: 'lodash', version: '4.17.21' },
    'express@4.18.2': { name: 'express', version: '4.18.2' },
  };
  const dups = findDuplicates(pkgs);
  assert.strictEqual(Object.keys(dups).length, 0);
});

// ── computeWeight tests ──

test('computeWeight: counts transitive deps', () => {
  const pkgs = {
    'express@4.18.2': { 
      name: 'express', version: '4.18.2',
      dependencies: { 'body-parser': '1.20.0', 'cookie': '0.5.0' }
    },
    'body-parser@1.20.0': { 
      name: 'body-parser', version: '1.20.0',
      dependencies: { 'debug': '2.6.9' }
    },
    'cookie@0.5.0': { name: 'cookie', version: '0.5.0', dependencies: {} },
    'debug@2.6.9': { name: 'debug', version: '2.6.9', dependencies: {} },
    'lodash@4.17.21': { name: 'lodash', version: '4.17.21', dependencies: {} },
  };
  const rootDeps = {
    dependencies: ['express', 'lodash'],
    devDependencies: [],
    optionalDependencies: [],
  };
  const result = computeWeight(pkgs, rootDeps);
  // express -> body-parser -> debug, + cookie = 3 transitive
  assert.ok(result.map['express'] >= 3, `express weight should be >= 3, got ${result.map['express']}`);
  assert.strictEqual(result.map['lodash'], 0);
  // sorted should have express first
  assert.strictEqual(result.sorted[0][0], 'express');
});

// ── summarizeLicenses tests ──

test('summarizeLicenses: counts license types', () => {
  const pkgs = {
    'a@1.0.0': { name: 'a', license: 'MIT' },
    'b@1.0.0': { name: 'b', license: 'MIT' },
    'c@1.0.0': { name: 'c', license: 'Apache-2.0' },
    'd@1.0.0': { name: 'd', license: null },
    'e@1.0.0': { name: 'e', license: { type: 'BSD' } },
  };
  const result = summarizeLicenses(pkgs);
  assert.strictEqual(result.counts['MIT'], 2);
  assert.strictEqual(result.counts['Apache-2.0'], 1);
  assert.strictEqual(result.counts['BSD'], 1);
  assert.strictEqual(result.unknown, 1);
  assert.strictEqual(result.total, 5);
});

// ── analyzeLockfile integration test ──

test('analyzeLockfile: v3 full analysis', () => {
  const analysis = analyzeLockfile(mockLockfileV3);
  assert.strictEqual(analysis.lockfileVersion, 3);
  assert.ok(analysis.totalPackages > 0, 'should have packages');
  assert.deepStrictEqual(analysis.rootDependencies.dependencies, ['express', 'lodash']);
});

test('analyzeLockfile: throws on invalid input', () => {
  assert.throws(() => analyzeLockfile(null), /Invalid lockfile/);
  assert.throws(() => analyzeLockfile("not json"), Error);
});

// ── formatReport tests ──

test('formatReport: text output contains key sections', () => {
  const analysis = analyzeLockfile(mockLockfileV3);
  const report = formatReport(analysis, { color: false, format: 'text' });
  assert.ok(report.includes('Dependency Health Report'));
  assert.ok(report.includes('Overview'));
  assert.ok(report.includes('Heaviest'));
  assert.ok(report.includes('Licenses'));
});

test('formatReport: json output is valid JSON', () => {
  const analysis = analyzeLockfile(mockLockfileV3);
  const report = formatReport(analysis, { format: 'json' });
  assert.doesNotThrow(() => JSON.parse(report));
});

test('formatReport: shows duplicates when found', () => {
  const pkgs = {
    'debug@2.6.9': { name: 'debug', version: '2.6.9', dependencies: {}, license: 'MIT' },
    'debug@4.3.4': { name: 'debug', version: '4.3.4', dependencies: {}, license: 'MIT' },
    'lodash@4.17.21': { name: 'lodash', version: '4.17.21', dependencies: {}, license: 'MIT' },
  };
  const analysis = {
    lockfileVersion: 3,
    totalPackages: 3,
    rootDependencies: { dependencies: [], devDependencies: [], optionalDependencies: [] },
    packages: pkgs,
    duplicates: findDuplicates(pkgs),
    weightMap: { map: {}, sorted: [] },
    licenseSummary: summarizeLicenses(pkgs),
  };
  const report = formatReport(analysis, { color: false });
  assert.ok(report.includes('Duplicates Found'));
  assert.ok(report.includes('debug'));
});

test('formatReport: shows "no duplicates" when clean', () => {
  const analysis = analyzeLockfile({
    lockfileVersion: 3,
    packages: {
      "": { dependencies: { "lodash": "^4.0.0" }, devDependencies: {} },
      "node_modules/lodash": { version: "4.17.21", license: "MIT" }
    }
  });
  const report = formatReport(analysis, { color: false });
  assert.ok(report.includes('No duplicates'));
});
