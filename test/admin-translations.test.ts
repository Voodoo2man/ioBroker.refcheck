import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import { targetUsageFamilyDiagnostic, targetUsageSourceDiagnostic } from '../src-admin/target-usage-presentation';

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
    assert.equal(locales.get('en')?.get('targetUsage'), 'Custom data point configuration');
    assert.equal(locales.get('de')?.get('targetUsage'), 'Custom-Datenpunkte in Konfiguration');
    assert.equal(locales.get('en')?.get('targetUsageUsed'), 'Found in configuration');
    assert.equal(locales.get('en')?.get('targetUsageNotReferenced'), 'Not found in configuration');
    assert.match(locales.get('en')?.get('targetUsageIntro') ?? '', /not runtime access/);
    const dynamicTargetUsage = locales.get('en')?.get('targetUsageDynamicTargetUsage') ?? '';
    assert.match(dynamicTargetUsage, /runtime/);
    assert.match(locales.get('de')?.get('targetUsageDynamicTargetUsage') ?? '', /Laufzeit/);
    assert.equal(targetUsageSourceDiagnostic('dynamic-target-usage', dynamicTargetUsage), dynamicTargetUsage);
    assert.equal(targetUsageSourceDiagnostic('source-limit', dynamicTargetUsage), 'source-limit');
    const stateListLimit = locales.get('en')?.get('targetUsageStateListLimit') ?? '';
    assert.match(stateListLimit, /2,000/);
    assert.match(stateListLimit, /only returned items/);
    assert.equal(targetUsageFamilyDiagnostic('state-list-limit', stateListLimit), stateListLimit);
    assert.equal(targetUsageFamilyDiagnostic('object-collection-error', stateListLimit), 'object-collection-error');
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
