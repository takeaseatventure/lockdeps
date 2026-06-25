#!/usr/bin/env node
'use strict';

const { analyzeLockfile, formatReport } = require('../lib/index.js');
const fs = require('fs');
const path = require('path');

function printUsage() {
  console.log(`
  lockdeps — Analyze your package-lock.json for duplicates, weight, and licenses

  Usage:
    lockdeps [options] [path-to-lockfile]

  Options:
    --json           Output as JSON instead of text report
    --no-color       Disable ANSI colors
    --duplicates     Show only duplicate packages
    --version, -v    Show version
    --help, -h       Show this help

  Examples:
    lockdeps                          # analyze ./package-lock.json
    lockdeps ./apps/api/package-lock.json
    lockdeps --json                   # machine-readable output
    lockdeps --no-color               # pipe-friendly
  `);
}

function main() {
  const args = process.argv.slice(2);
  
  // Parse flags
  let jsonOutput = false;
  let color = true;
  let dupsOnly = false;
  let lockfileArg = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case '--json': jsonOutput = true; break;
      case '--no-color': color = false; break;
      case '--duplicates': dupsOnly = true; break;
      case '--version':
      case '-v':
        console.log(require('../package.json').version);
        process.exit(0);
      case '--help':
      case '-h':
        printUsage();
        process.exit(0);
      default:
        if (arg.startsWith('--')) {
          console.error(`Unknown option: ${arg}`);
          printUsage();
          process.exit(1);
        }
        lockfileArg = arg;
    }
  }

  // Find lockfile
  const lockfile = lockfileArg || 
    path.join(process.cwd(), 'package-lock.json');

  if (!fs.existsSync(lockfile)) {
    // Also check for npm-shrinkwrap.json
    const shrinkwrap = path.join(path.dirname(lockfile), 'npm-shrinkwrap.json');
    if (fs.existsSync(shrinkwrap)) {
      return run(shrinkwrap, { jsonOutput, color, dupsOnly });
    }
    console.error(`Error: No lockfile found at ${lockfile}`);
    console.error('Run this command in a directory with package-lock.json');
    process.exit(1);
  }

  run(lockfile, { jsonOutput, color, dupsOnly });
}

function run(lockfile, { jsonOutput, color, dupsOnly }) {
  try {
    const analysis = analyzeLockfile(lockfile);

    if (jsonOutput) {
      const output = dupsOnly 
        ? JSON.stringify({ duplicates: analysis.duplicates }, null, 2)
        : JSON.stringify(analysis, null, 2);
      console.log(output);
      return;
    }

    if (dupsOnly) {
      const dupNames = Object.keys(analysis.duplicates);
      if (dupNames.length === 0) {
        console.log('No duplicate packages found.');
      } else {
        for (const name of dupNames) {
          const dup = analysis.duplicates[name];
          console.log(`${name} (${dup.count} copies): ${dup.versions.join(', ')}`);
        }
      }
      return;
    }

    const report = formatReport(analysis, { color, format: 'text' });
    console.log(report);

    // Exit with non-zero if duplicates found (useful for CI)
    const dupCount = Object.keys(analysis.duplicates).length;
    if (dupCount > 0) {
      process.exit(0); // Don't fail CI, just report
    }

  } catch (err) {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  }
}

main();
