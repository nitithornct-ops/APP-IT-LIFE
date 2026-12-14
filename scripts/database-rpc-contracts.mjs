import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import ts from 'typescript';

/** Inspect syntax only: never import application code or execute RPCs. */
export function rpcNamesInSource(sourceText) {
  const source = ts.createSourceFile('source.ts', sourceText, ts.ScriptTarget.Latest, true);
  const names = new Set();
  function visit(node) {
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)
      && node.expression.name.text === 'rpc' && node.arguments[0]
      && (ts.isStringLiteral(node.arguments[0]) || ts.isNoSubstitutionTemplateLiteral(node.arguments[0]))) {
      names.add(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return [...names].sort();
}

export async function requiredRpcNames(directory) {
  const names = new Set();
  async function visit(path) {
    for (const entry of await readdir(path, { withFileTypes: true })) {
      const child = join(path, entry.name);
      if (entry.isDirectory()) await visit(child);
      else if (entry.name.endsWith('.ts')) {
        for (const name of rpcNamesInSource(await readFile(child, 'utf8'))) names.add(name);
      }
    }
  }
  await visit(directory);
  return [...names].sort();
}

export function missingRpcNames(schema, required) {
  if (!schema || typeof schema.paths !== 'object' || schema.paths === null || Array.isArray(schema.paths)) {
    throw new Error('Database did not return an OpenAPI paths object');
  }
  return [...new Set(required)].filter((name) => {
    const path = schema.paths[`/rpc/${name}`];
    return !path || (!path.post && !path.get);
  }).sort();
}
