import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';

const requiredLocales = ['de', 'en', 'es', 'fr', 'it', 'nl', 'pl', 'pt', 'ru', 'uk', 'zh-cn'];

function propertyName(name: ts.PropertyName): string | undefined {
    if (ts.isIdentifier(name) || ts.isStringLiteral(name)) {
        return name.text;
    }
    return undefined;
}

void test('dashboard translations cover every required locale with matching non-empty keys', () => {
    const source = ts.createSourceFile(
        'src-admin/dashboard.ts',
        readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8'),
        ts.ScriptTarget.Latest,
        true,
        ts.ScriptKind.TS,
    );
    let translations: ts.ObjectLiteralExpression | undefined;
    for (const statement of source.statements) {
        if (!ts.isVariableStatement(statement)) {
            continue;
        }
        for (const declaration of statement.declarationList.declarations) {
            if (
                ts.isIdentifier(declaration.name) &&
                declaration.name.text === 'TEXT' &&
                declaration.initializer &&
                ts.isObjectLiteralExpression(declaration.initializer)
            ) {
                translations = declaration.initializer;
            }
        }
    }
    assert.ok(translations, 'dashboard TEXT dictionary exists');

    const locales = new Map<string, Map<string, string>>();
    for (const property of translations.properties) {
        if (!ts.isPropertyAssignment(property) || !propertyName(property.name)) {
            continue;
        }
        assert.ok(ts.isObjectLiteralExpression(property.initializer));
        const entries = new Map<string, string>();
        for (const entry of property.initializer.properties) {
            if (!ts.isPropertyAssignment(entry) || !propertyName(entry.name)) {
                continue;
            }
            assert.ok(
                ts.isStringLiteral(entry.initializer) || ts.isNoSubstitutionTemplateLiteral(entry.initializer),
                `${propertyName(property.name)}.${propertyName(entry.name)} is a string`,
            );
            entries.set(propertyName(entry.name)!, entry.initializer.text);
        }
        locales.set(propertyName(property.name)!, entries);
    }

    assert.deepEqual([...locales.keys()].sort(), requiredLocales);
    const englishKeys = [...(locales.get('en')?.keys() ?? [])].sort();
    assert.ok(englishKeys.length > 0);
    for (const locale of requiredLocales) {
        const entries = locales.get(locale)!;
        assert.deepEqual([...entries.keys()].sort(), englishKeys, `${locale} has the same translation keys`);
        for (const [key, value] of entries) {
            assert.ok(value.trim(), `${locale}.${key} is not empty`);
        }
    }
});
