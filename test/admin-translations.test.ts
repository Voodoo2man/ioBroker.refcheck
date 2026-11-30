import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import ts from 'typescript';
import {
    targetUsageFamilyDiagnostic,
    targetUsageFilterMatches,
    targetUsageSourceDiagnostic,
} from '../src-admin/target-usage-presentation';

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
    const guidanceToggleLabels: Record<string, string> = {
        de: 'Hinweise anzeigen',
        en: 'Show guidance',
        es: 'Mostrar orientación',
        fr: 'Afficher les explications',
        it: 'Mostra le spiegazioni',
        nl: 'Toelichting tonen',
        pl: 'Pokaż objaśnienia',
        pt: 'Mostrar orientações',
        ru: 'Показать пояснения',
        uk: 'Показати пояснення',
        'zh-cn': '显示说明',
    };
    for (const [locale, label] of Object.entries(guidanceToggleLabels)) {
        assert.equal(locales.get(locale)?.get('guidanceToggle'), label, `${locale} finding guidance toggle`);
    }
    assert.equal(locales.get('en')?.get('targetUsage'), 'Unused custom data points');
    assert.equal(locales.get('de')?.get('targetUsage'), 'Unbenutzte Custom-Datenpunkte');
    assert.equal(locales.get('en')?.get('targetUsageReview'), 'Review candidates');
    const noReferenceLabels: Record<string, string> = {
        de: 'Keine Referenz/Verbindung gefunden',
        en: 'No reference found',
        es: 'No se encontró ninguna referencia',
        fr: 'Aucune référence trouvée',
        it: 'Nessun riferimento trovato',
        nl: 'Geen verwijzing gevonden',
        pl: 'Nie znaleziono odwołania',
        pt: 'Nenhuma referência encontrada',
        ru: 'Ссылка не найдена',
        uk: 'Посилання не знайдено',
        'zh-cn': '未找到引用',
    };
    for (const [locale, label] of Object.entries(noReferenceLabels)) {
        assert.equal(locales.get(locale)?.get('targetUsageNotReferenced'), label, `${locale} no-reference label`);
    }
    const compactUsageBadgeLabels: Record<string, { notReferenced: string; used: string; unknown: string }> = {
        de: { notReferenced: 'Kein Treffer', used: 'Verwendet', unknown: 'Unklar' },
        en: { notReferenced: 'No match', used: 'Referenced', unknown: 'Unclear' },
        es: { notReferenced: 'Sin coincidencia', used: 'Referenciado', unknown: 'Incierto' },
        fr: { notReferenced: 'Aucun résultat', used: 'Référencé', unknown: 'Incertain' },
        it: { notReferenced: 'Nessun riscontro', used: 'Usato', unknown: 'Incerto' },
        nl: { notReferenced: 'Geen treffer', used: 'Gebruikt', unknown: 'Onzeker' },
        pl: { notReferenced: 'Brak trafienia', used: 'Używany', unknown: 'Niejasny' },
        pt: { notReferenced: 'Sem correspondência', used: 'Usado', unknown: 'Incerto' },
        ru: { notReferenced: 'Нет совпадения', used: 'Используется', unknown: 'Неясно' },
        uk: { notReferenced: 'Немає збігу', used: 'Використовується', unknown: 'Неясно' },
        'zh-cn': { notReferenced: '未匹配', used: '已引用', unknown: '不明确' },
    };
    for (const [locale, labels] of Object.entries(compactUsageBadgeLabels)) {
        assert.deepEqual(
            {
                notReferenced: locales.get(locale)?.get('targetUsageNotReferencedBadge'),
                used: locales.get(locale)?.get('targetUsageUsedBadge'),
                unknown: locales.get(locale)?.get('targetUsageUnknownBadge'),
            },
            labels,
            `${locale} compact custom data point badges`,
        );
    }
    assert.equal(locales.get('en')?.get('targetUsageUsed'), 'Referenced (confirmed)');
    assert.equal(locales.get('de')?.get('targetUsageUsed'), 'Verwendet (bestätigt)');
    const usageIntro = locales.get('en')?.get('targetUsageIntro') ?? '';
    assert.match(usageIntro, /not runtime access/);
    assert.match(usageIntro, /not confirmed unused/);
    const incompleteUsage = locales.get('en')?.get('targetUsageIncomplete') ?? '';
    assert.match(incompleteUsage, /Overall coverage is partial/);
    assert.match(incompleteUsage, /No reference found/);
    assert.match(incompleteUsage, /confirmed unused/);
    const dynamicTargetUsage = locales.get('en')?.get('targetUsageDynamicTargetUsage') ?? '';
    assert.match(dynamicTargetUsage, /runtime/);
    assert.match(dynamicTargetUsage, /targetless dynamic candidate stays unknown/);
    assert.match(
        locales.get('de')?.get('targetUsageDynamicTargetUsage') ?? '',
        /dynamische Referenz ohne konkretes Ziel bleibt unbekannt/,
    );
    assert.equal(targetUsageSourceDiagnostic('dynamic-target-usage', dynamicTargetUsage), dynamicTargetUsage);
    const objectScanIncomplete = locales.get('en')?.get('targetUsageObjectScanIncomplete') ?? '';
    assert.match(objectScanIncomplete, /some matches may be missing/);
    assert.equal(
        targetUsageSourceDiagnostic('object-scan-incomplete', dynamicTargetUsage, objectScanIncomplete),
        objectScanIncomplete,
    );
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

void test('custom data point result rows use compact badges and keep full labels in counters and filters', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const renderStart = dashboard.indexOf('function renderTargetUsage(): string {');
    const renderEnd = dashboard.indexOf('function renderTargetUsageDialog(): string {', renderStart);
    assert.notEqual(renderStart, -1, 'custom data point result renderer exists');
    assert.notEqual(renderEnd, -1, 'custom data point result renderer ends before its dialog');
    const renderer = dashboard.slice(renderStart, renderEnd);

    assert.match(
        renderer,
        /const statusLabel =\s*item\.status === 'used'\s*\? t\('targetUsageUsedBadge'\)\s*:\s*item\.status === 'not-referenced'\s*\? t\('targetUsageNotReferencedBadge'\)\s*:\s*t\('targetUsageUnknownBadge'\);/,
    );
    assert.match(renderer, /class="finding-row target-usage-row"/);
    for (const fullLabelKey of ['targetUsageUsed', 'targetUsageNotReferenced', 'targetUsageUnknown']) {
        assert.equal(
            (renderer.match(new RegExp(`t\\('${fullLabelKey}'\\)`, 'g')) ?? []).length,
            2,
            `${fullLabelKey} remains in its counter and filter`,
        );
    }

    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.match(
        styles,
        /\.finding-row\.target-usage-row\s*\{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\) max-content;/,
    );
    assert.match(
        styles,
        /\.finding-row\.target-usage-row \.finding-outcome\s*\{\s*white-space: nowrap;\s*overflow-wrap: normal;/,
    );
    assert.match(styles, /\.finding-id\s*\{[^}]*overflow-wrap: anywhere;/s);
    assert.match(styles, /\.finding-source\s*\{[^}]*min-width: 0;[^}]*overflow-wrap: anywhere;/s);
    const containerStart = styles.indexOf('@container (max-width: 28rem)');
    const containerEnd = styles.indexOf('.toolbar', containerStart);
    const narrowStyles = styles.slice(containerStart, containerEnd);
    assert.match(
        narrowStyles,
        /\.finding-row\.target-usage-row\s*\{\s*grid-template-columns: minmax\(0, 1fr\) max-content;/,
    );
    assert.match(narrowStyles, /\.finding-row\.target-usage-row \.finding-source\s*\{\s*grid-column: 1;/);
    assert.match(narrowStyles, /\.finding-row\.target-usage-row \.finding-outcome\s*\{\s*grid-column: 2;/);
});

void test('finding details guidance is collapsed and the wider layout is scoped to desktop details', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const modalStart = dashboard.indexOf('function renderModal(');
    const modalEnd = dashboard.indexOf('function bind():', modalStart);
    assert.notEqual(modalStart, -1, 'finding details modal renderer exists');
    assert.notEqual(modalEnd, -1, 'finding details modal renderer ends before bind');
    const modal = dashboard.slice(modalStart, modalEnd);
    assert.match(modal, /<section class="dialog finding-dialog"/);
    assert.match(
        modal,
        /<details class="finding-guidance-disclosure">\s*<summary class="button button-secondary">\$\{esc\(t\('guidanceToggle'\)\)\}<\/summary>/,
    );
    assert.doesNotMatch(modal, /<details class="finding-guidance-disclosure"[^>]*\bopen\b/);
    assert.match(
        modal,
        /<h3 id="meaningTitle">\$\{esc\(t\('meaningTitle'\)\)\}<\/h3><p>\$\{esc\(guidance\.meaning\)\}<\/p>/,
    );
    assert.match(
        modal,
        /<h3 id="actionTitle">\$\{esc\(t\('actionTitle'\)\)\}<\/h3><p>\$\{esc\(guidance\.action\)\}<\/p>/,
    );
    assert.match(dashboard, /data-action="targetUsageBackdrop"><section class="dialog"/);

    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.match(styles, /\.dialog\s*\{[^}]*width: min\(680px, 100%\)/s);
    assert.match(
        styles,
        /@media \(min-width: 861px\)\s*\{\s*\.dialog\.finding-dialog\s*\{\s*width: min\(920px, 100%\);/,
    );
});

void test('review filters preserve confirmed references as a selectable result', () => {
    assert.equal(targetUsageFilterMatches('used', 'review'), false);
    assert.equal(targetUsageFilterMatches('not-referenced', 'review'), true);
    assert.equal(targetUsageFilterMatches('unknown', 'review'), true);
    assert.equal(targetUsageFilterMatches('used', 'used'), true);
    assert.equal(targetUsageFilterMatches('not-referenced', 'used'), false);
    assert.equal(targetUsageFilterMatches('unknown', 'unknown'), true);
});
