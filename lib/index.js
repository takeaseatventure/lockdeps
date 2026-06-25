'use strict';

/**
 * lockdeps — lockfile health analyzer
 * 
 * Parses package-lock.json (v2/v3 format) and produces:
 * - Duplicate detection (same package at multiple versions)
 * - Direct vs transitive dependency counts
 * - Per-package weight (how many transitive deps each direct dep pulls in)
 * - License summary (from lockfile metadata)
 */

const fs = require('fs');
const path = require('path');

/**
 * Parse a package-lock.json file and extract the dependency graph.
 * Supports lockfile versions 1, 2, and 3.
 * 
 * @param {string|object} lockfile - Path to lockfile or parsed object
 * @returns {object} Analysis result
 */
function analyzeLockfile(lockfile) {
  let lock;
  if (typeof lockfile === 'string') {
    const raw = fs.readFileSync(lockfile, 'utf8');
    lock = JSON.parse(raw);
  } else {
    lock = lockfile;
  }

  if (!lock || typeof lock !== 'object') {
    throw new Error('Invalid lockfile: not an object');
  }

  const version = lock.lockfileVersion || 1;
  const packages = extractPackages(lock, version);
  const rootDeps = extractRootDeps(lock, version);

  return {
    lockfileVersion: version,
    totalPackages: Object.keys(packages).length,
    rootDependencies: rootDeps,
    packages,
    duplicates: findDuplicates(packages),
    weightMap: computeWeight(packages, rootDeps),
    licenseSummary: summarizeLicenses(packages),
  };
}

/**
 * Extract all packages from the lockfile.
 * Handles v1 (dependencies tree), v2/v3 (packages flat map).
 */
function extractPackages(lock, version) {
  const result = {};

  if (version >= 2 && lock.packages) {
    // v2/v3: flat map keyed by path
    for (const [pkgPath, info] of Object.entries(lock.packages)) {
      if (pkgPath === '' ) continue; // root package
      const name = packageNameFromPath(pkgPath);
      if (!name) continue;
      const version = info.version || 'unknown';
      const key = `${name}@${version}`;
      if (!result[key]) {
        result[key] = {
          name,
          version,
          resolved: info.resolved || null,
          integrity: info.integrity || null,
          license: info.license || null,
          dependencies: info.dependencies || {},
          devDependencies: info.devDependencies || {},
          peerDependencies: info.peerDependencies || {},
          path: pkgPath,
          dev: isDevPackage(pkgPath, lock),
          optional: info.optional || false,
        };
      }
    }
  } else if (lock.dependencies) {
    // v1: nested dependencies tree
    flattenV1(lock.dependencies, '', result);
  }

  return result;
}

/**
 * Extract package name from a lockfile v2/v3 path.
 * e.g., "node_modules/foo" -> "foo"
 * e.g., "node_modules/@scope/bar" -> "@scope/bar"
 * e.g., "node_modules/foo/node_modules/bar" -> "bar" (nested)
 */
function packageNameFromPath(pkgPath) {
  if (!pkgPath || typeof pkgPath !== 'string') return null;
  // Remove leading "node_modules/"
  const cleaned = pkgPath.replace(/^(node_modules\/)+/, '');
  // If there's still "node_modules/" in it, take the last segment
  const parts = cleaned.split(/node_modules\//);
  const last = parts[parts.length - 1];
  return last || null;
}

/**
 * Flatten v1 nested dependencies into a flat map.
 */
function flattenV1(deps, prefix, result) {
  for (const [name, info] of Object.entries(deps || {})) {
    const version = info.version || 'unknown';
    const key = `${name}@${version}`;
    if (!result[key]) {
      result[key] = {
        name,
        version,
        resolved: info.resolved || null,
        integrity: info.integrity || null,
        license: info.license || null,
        dependencies: info.requires || {},
        devDependencies: {},
        peerDependencies: info.peerDependencies || {},
        path: prefix ? `${prefix}/node_modules/${name}` : `node_modules/${name}`,
        dev: info.dev || false,
        optional: info.optional || false,
      };
    }
    if (info.dependencies) {
      flattenV1(info.dependencies, `${prefix ? prefix + '/' : ''}node_modules/${name}`, result);
    }
  }
}

/**
 * Determine if a package is dev-only (only in devDependencies of root).
 */
function isDevPackage(pkgPath, lock) {
  // Check root devDependencies
  const rootDevDeps = lock.devDependencies || (lock.packages && lock.packages[''] && lock.packages[''].devDependencies) || {};
  const name = packageNameFromPath(pkgPath);
  if (rootDevDeps[name]) return false; // Could be both, but we can't tell easily
  
  // For v2/v3, check if the package is in the dev branch
  // This is a simplification — npm doesn't mark individual packages
  return false;
}

/**
 * Extract root-level direct dependencies from the lockfile.
 */
function extractRootDeps(lock, version) {
  if (version >= 2 && lock.packages && lock.packages['']) {
    const root = lock.packages[''];
    return {
      dependencies: Object.keys(root.dependencies || {}),
      devDependencies: Object.keys(root.devDependencies || {}),
      optionalDependencies: Object.keys(root.optionalDependencies || {}),
    };
  }
  return {
    dependencies: Object.keys(lock.dependencies || {}),
    devDependencies: Object.keys(lock.devDependencies || {}),
    optionalDependencies: Object.keys(lock.optionalDependencies || {}),
  };
}

/**
 * Find packages that are installed at multiple versions.
 */
function findDuplicates(packages) {
  const byName = {};
  for (const pkg of Object.values(packages)) {
    if (!byName[pkg.name]) byName[pkg.name] = [];
    byName[pkg.name].push(pkg);
  }

  const duplicates = {};
  for (const [name, entries] of Object.entries(byName)) {
    const uniqueVersions = [...new Set(entries.map(e => e.version))];
    if (uniqueVersions.length > 1) {
      duplicates[name] = {
        versions: uniqueVersions,
        count: entries.length,
        entries,
      };
    }
  }

  return duplicates;
}

/**
 * Compute "weight" — how many unique packages each direct dependency
 * potentially pulls in. This is a heuristic based on the dependency graph.
 */
function computeWeight(packages, rootDeps) {
  const allDirect = [
    ...rootDeps.dependencies,
    ...rootDeps.devDependencies,
  ];

  const weightMap = {};
  
  for (const depName of allDirect) {
    // Find all packages with this name
    const matching = Object.values(packages).filter(p => p.name === depName);
    if (matching.length === 0) continue;

    // BFS to find all transitive deps
    const visited = new Set();
    const queue = [depName];
    
    while (queue.length > 0) {
      const current = queue.shift();
      if (visited.has(current)) continue;
      visited.add(current);
      
      // Find all versions of this package
      const currentPkgs = Object.values(packages).filter(p => p.name === current);
      for (const pkg of currentPkgs) {
        const subDeps = Object.keys(pkg.dependencies || {});
        for (const sub of subDeps) {
          if (!visited.has(sub)) queue.push(sub);
        }
      }
    }
    
    weightMap[depName] = visited.size - 1; // exclude self
  }

  // Sort by weight descending
  const sorted = Object.entries(weightMap)
    .sort((a, b) => b[1] - a[1]);

  return {
    map: weightMap,
    sorted,
  };
}

/**
 * Summarize licenses across all packages.
 */
function summarizeLicenses(packages) {
  const counts = {};
  let unknown = 0;

  for (const pkg of Object.values(packages)) {
    let license = pkg.license;
    if (!license) {
      unknown++;
      continue;
    }
    // Normalize: some lockfiles have {type: "MIT"} or "MIT"
    if (typeof license === 'object') {
      license = license.type || 'unknown';
    }
    license = String(license).trim();
    counts[license] = (counts[license] || 0) + 1;
  }

  return {
    counts,
    unknown,
    total: Object.keys(packages).length,
  };
}

/**
 * Format a human-readable report.
 */
function formatReport(analysis, options = {}) {
  const { color = true, format = 'text' } = options;

  if (format === 'json') {
    return JSON.stringify(analysis, null, 2);
  }

  const c = color ? {
    reset: '\x1b[0m', bold: '\x1b[1m',
    red: '\x1b[31m', green: '\x1b[32m', yellow: '\x1b[33m',
    blue: '\x1b[34m', magenta: '\x1b[35m', cyan: '\x1b[36m',
    gray: '\x1b[90m',
  } : {
    reset: '', bold: '', red: '', green: '', yellow: '',
    blue: '', magenta: '', cyan: '', gray: '',
  };

  const lines = [];
  
  // Header
  lines.push(`${c.bold}📦 lockdeps — Dependency Health Report${c.reset}`);
  lines.push(`${c.gray}─────────────────────────────────────${c.reset}`);
  lines.push('');

  // Overview
  const totalDeps = analysis.rootDependencies.dependencies.length;
  const totalDevDeps = analysis.rootDependencies.devDependencies.length;
  const totalTransitive = analysis.totalPackages - totalDeps - totalDevDeps;
  
  lines.push(`${c.bold}Overview${c.reset}`);
  lines.push(`  Total packages (incl. transitive): ${c.cyan}${analysis.totalPackages}${c.reset}`);
  lines.push(`  Direct dependencies:              ${c.cyan}${totalDeps}${c.reset}`);
  lines.push(`  Dev dependencies:                 ${c.gray}${totalDevDeps}${c.reset}`);
  lines.push(`  Transitive dependencies:          ${c.cyan}${Math.max(0, totalTransitive)}${c.reset}`);
  lines.push('');

  // Duplicates
  const dupNames = Object.keys(analysis.duplicates);
  if (dupNames.length > 0) {
    lines.push(`${c.bold}${c.yellow}⚠  Duplicates Found (${dupNames.length})${c.reset}`);
    for (const name of dupNames.slice(0, 20)) {
      const dup = analysis.duplicates[name];
      const versions = dup.versions.map(v => `${c.yellow}${v}${c.reset}`).join(', ');
      lines.push(`  ${name} ${c.gray}—${c.reset} ${dup.count} copies ${c.gray}(${versions})${c.reset}`);
    }
    if (dupNames.length > 20) {
      lines.push(`  ${c.gray}... and ${dupNames.length - 20} more${c.reset}`);
    }
    lines.push('');
  } else {
    lines.push(`${c.bold}${c.green}✓ No duplicates found${c.reset}`);
    lines.push('');
  }

  // Heaviest dependencies
  const topHeavy = analysis.weightMap.sorted.filter(([name]) => 
    analysis.rootDependencies.dependencies.includes(name) ||
    analysis.rootDependencies.devDependencies.includes(name)
  ).slice(0, 10);

  if (topHeavy.length > 0) {
    lines.push(`${c.bold}Heaviest Dependencies (by transitive count)${c.reset}`);
    const maxName = Math.max(...topHeavy.map(([n]) => n.length), 15);
    for (const [name, weight] of topHeavy) {
      const isDev = analysis.rootDependencies.devDependencies.includes(name);
      const bar = '█'.repeat(Math.min(weight, 30));
      const label = name.padEnd(maxName);
      const devTag = isDev ? ` ${c.gray}(dev)${c.reset}` : '';
      lines.push(`  ${c.cyan}${label}${c.reset} ${c.gray}${String(weight).padStart(4)}${c.reset} ${c.magenta}${bar}${c.reset}${devTag}`);
    }
    lines.push('');
  }

  // License summary
  lines.push(`${c.bold}Licenses${c.reset}`);
  const licEntries = Object.entries(analysis.licenseSummary.counts)
    .sort((a, b) => b[1] - a[1]);
  for (const [license, count] of licEntries.slice(0, 10)) {
    lines.push(`  ${license.padEnd(30)} ${c.cyan}${count}${c.reset}`);
  }
  if (analysis.licenseSummary.unknown > 0) {
    lines.push(`  ${c.gray}${'unknown'.padEnd(30)} ${analysis.licenseSummary.unknown}${c.reset}`);
  }
  lines.push('');

  return lines.join('\n');
}

module.exports = {
  analyzeLockfile,
  extractPackages,
  extractRootDeps,
  findDuplicates,
  computeWeight,
  summarizeLicenses,
  formatReport,
  packageNameFromPath,
};
