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
    const referenceIssuesTabLabels: Record<string, string> = {
        de: 'Referenzprobleme',
        en: 'Reference issues',
        es: 'Problemas de referencias',
        fr: 'Problèmes de référence',
        it: 'Problemi di riferimento',
        nl: 'Referentieproblemen',
        pl: 'Problemy z referencjami',
        pt: 'Problemas de referência',
        ru: 'Проблемы со ссылками',
        uk: 'Проблеми з посиланнями',
        'zh-cn': '引用问题',
    };
    for (const [locale, label] of Object.entries(referenceIssuesTabLabels)) {
        assert.equal(locales.get(locale)?.get('referenceIssuesTab'), label, `${locale} reference issues tab`);
    }
    const referencePickerLabels: Record<string, string> = {
        de: 'Objekte durchsuchen…',
        en: 'Browse objects…',
        es: 'Explorar objetos…',
        fr: 'Parcourir les objets…',
        it: 'Sfoglia oggetti…',
        nl: 'Objecten doorzoeken…',
        pl: 'Przeglądaj obiekty…',
        pt: 'Procurar objetos…',
        ru: 'Обзор объектов…',
        uk: 'Переглянути об’єкти…',
        'zh-cn': '浏览对象…',
    };
    for (const [locale, label] of Object.entries(referencePickerLabels)) {
        assert.equal(locales.get(locale)?.get('referenceSearchBrowse'), label, `${locale} object picker button`);
        assert.ok(locales.get(locale)?.get('referencePickerUnavailable'), `${locale} object picker error`);
    }
    const targetUsageTabLabels: Record<string, string> = {
        de: 'Custom Datenpunkte',
        en: 'Custom data points',
        es: 'Puntos de datos personalizados',
        fr: 'Points de données personnalisés',
        it: 'Punti dati personalizzati',
        nl: 'Aangepaste gegevenspunten',
        pl: 'Niestandardowe punkty danych',
        pt: 'Pontos de dados personalizados',
        ru: 'Пользовательские точки данных',
        uk: 'Користувацькі точки даних',
        'zh-cn': '自定义数据点',
    };
    for (const [locale, label] of Object.entries(targetUsageTabLabels)) {
        assert.equal(locales.get(locale)?.get('targetUsage'), label, `${locale} custom data points tab`);
    }
    assert.equal(locales.get('en')?.get('targetUsageReview'), 'Review candidates');
    for (const locale of requiredLocales) {
        for (const key of [
            'aliasBatchReferencesChanged',
            'aliasBatchStoppedAfterReferenceChange',
            'aliasBatchReferenceCheckFailed',
        ]) {
            assert.ok(locales.get(locale)?.get(key), `${locale}.${key} is translated`);
        }
    }
    assert.match(locales.get('en')?.get('aliasBatchReferenceCheckFailed') ?? '', /Prepare the deletion again/);
    assert.match(locales.get('de')?.get('aliasBatchReferencesChanged') ?? '', /erneut vor/);
    assert.equal(locales.get('en')?.get('aliasBatchPreparing'), 'Preparing alias deletion…');
    assert.equal(locales.get('de')?.get('aliasBatchPreparing'), 'Alias-Löschung wird vorbereitet…');
    assert.match(locales.get('en')?.get('aliasBatchBackupRestore') ?? '', /same ID may be overwritten/);
    assert.match(locales.get('de')?.get('aliasBatchBackupRestore') ?? '', /derselben ID kann überschrieben werden/);
    const adminLoginInstructions: Record<string, string> = {
        de: 'Melde dich als Administrator in Admin an',
        en: 'Log in to Admin as an administrator',
        es: 'Inicia sesión en Admin como administrador',
        fr: 'Connectez-vous à Admin en tant qu’administrateur',
        it: 'Accedi ad Admin come amministratore',
        nl: 'Meld je bij Admin aan als beheerder',
        pl: 'Zaloguj się do Admin jako administrator',
        pt: 'Inicie sessão no Admin como administrador',
        ru: 'Войдите в Admin как администратор',
        uk: 'Увійдіть в Admin як адміністратор',
        'zh-cn': '请以管理员身份登录 Admin',
    };
    for (const [locale, instruction] of Object.entries(adminLoginInstructions)) {
        for (const key of ['aliasObjectForbidden', 'aliasRepairForbidden', 'acl']) {
            assert.ok(locales.get(locale)?.get(key)?.includes(instruction), `${locale}.${key} instructs admin login`);
        }
    }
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
    const targetUsageReferenceSearchLabels: Record<string, string> = {
        de: 'In Referenzsuche anzeigen',
        en: 'Show in reference search',
        es: 'Mostrar en la búsqueda de referencias',
        fr: 'Afficher dans la recherche de références',
        it: 'Mostra nella ricerca dei riferimenti',
        nl: 'Tonen in referentiezoekopdracht',
        pl: 'Pokaż w wyszukiwaniu odwołań',
        pt: 'Mostrar na pesquisa de referências',
        ru: 'Показать в поиске ссылок',
        uk: 'Показати в пошуку посилань',
        'zh-cn': '在引用搜索中显示',
    };
    for (const [locale, label] of Object.entries(targetUsageReferenceSearchLabels)) {
        assert.equal(
            locales.get(locale)?.get('targetUsageReferenceSearch'),
            label,
            `${locale} target usage reference search button`,
        );
    }
    const usageIntro = locales.get('en')?.get('targetUsageIntro') ?? '';
    assert.match(usageIntro, /not runtime access/);
    assert.match(usageIntro, /Partial coverage may miss matches/);
    const incompleteUsage = locales.get('en')?.get('targetUsageIncomplete') ?? '';
    assert.match(incompleteUsage, /Overall coverage is partial/);
    assert.match(incompleteUsage, /“Unknown”/);
    assert.match(incompleteUsage, /“No reference found”/);
    assert.match(incompleteUsage, /does not prove they are unused/);
    assert.equal(locales.get('de')?.get('targetUsageIncompleteSummary'), 'Hinweis zur Teilabdeckung');
    for (const locale of requiredLocales) {
        assert.ok(
            locales.get(locale)?.get('targetUsageIncompleteSummary')?.trim(),
            `${locale}.targetUsageIncompleteSummary is not empty`,
        );
    }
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
    assert.match(stateListLimit, /100,000/);
    for (const locale of requiredLocales) {
        assert.match(locales.get(locale)?.get('targetUsageStateListLimit') ?? '', /100[,. ]000/, locale);
    }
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

void test('Admin tab label includes Refcheck in every supported language', () => {
    const ioPackage = JSON.parse(readFileSync(join(process.cwd(), 'io-package.json'), 'utf8')) as {
        common: { adminTab: { name: Record<string, string> } };
    };
    const names = ioPackage.common.adminTab.name;
    assert.deepEqual(Object.keys(names).sort(), [...requiredLocales].sort());
    assert.deepEqual(names, {
        en: 'Refcheck – Reference Check',
        de: 'Refcheck – Reference Check',
        ru: 'Refcheck – Reference Check',
        pt: 'Refcheck – Reference Check',
        nl: 'Refcheck – Reference Check',
        fr: 'Refcheck – Reference Check',
        it: 'Refcheck – Reference Check',
        es: 'Refcheck – Reference Check',
        pl: 'Refcheck – Reference Check',
        uk: 'Refcheck – Reference Check',
        'zh-cn': 'Refcheck – Reference Check',
    });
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

void test('finding details guidance is collapsed and detail content stays vertically stacked', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const modalStart = dashboard.indexOf('function renderModal(');
    const modalEnd = dashboard.indexOf('function bind():', modalStart);
    assert.notEqual(modalStart, -1, 'finding details modal renderer exists');
    assert.notEqual(modalEnd, -1, 'finding details modal renderer ends before bind');
    const modal = dashboard.slice(modalStart, modalEnd);
    assert.match(modal, /<section class="dialog finding-dialog"/);
    assert.match(
        modal,
        /<details class="finding-guidance-disclosure">\s*<summary>\$\{esc\(t\('guidanceToggle'\)\)\}<\/summary>/,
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
    assert.match(
        styles,
        /\.finding-guidance-disclosure > summary\s*\{[^}]*border:\s*0;[^}]*padding:\s*0;[^}]*background:\s*transparent;[^}]*box-shadow:\s*none;/s,
    );
    assert.match(styles, /\.finding-guidance-disclosure > summary::before\s*\{[^}]*transform: rotate\(-45deg\)/s);
    assert.match(
        styles,
        /\.finding-guidance-disclosure\[open\] > summary::before\s*\{[^}]*transform: rotate\(45deg\)/s,
    );
    assert.match(styles, /\.dialog\s*\{[^}]*width: min\(680px, 100%\)/s);
    assert.match(
        styles,
        /@media \(min-width: 861px\)\s*\{\s*\.dialog\.finding-dialog\s*\{\s*width: min\(920px, 100%\);/,
    );
    assert.match(styles, /\.finding-dialog \.detail-grid\s*\{\s*grid-template-columns: minmax\(0, 1fr\);\s*gap: 2px;/);
    assert.match(styles, /\.finding-action-groups\s*\{\s*display: flex;/);
    const actionGroupStart = styles.indexOf('.finding-action-group {');
    const actionGroupEnd = styles.indexOf('.finding-action-group .button', actionGroupStart);
    assert.ok(actionGroupStart >= 0 && actionGroupEnd > actionGroupStart, 'action group styles exist');
    assert.match(styles.slice(actionGroupStart, actionGroupEnd), /display: flex;/);
    assert.doesNotMatch(styles.slice(actionGroupStart, actionGroupEnd), /\b(?:padding|border|background)\s*:/);
    assert.match(
        styles,
        /\.finding-dialog \.button-secondary,\s*\.finding-dialog \.button-quiet\s*\{\s*border-color: color-mix\(in srgb, var\(--teal\) 35%, var\(--line\)\);/,
    );
});

void test('dashboard header keeps only the integration status pill and preserves routing', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const headerStart = dashboard.indexOf('<header class="topbar">');
    const headerEnd = dashboard.indexOf('</header>', headerStart);
    assert.ok(headerStart >= 0 && headerEnd > headerStart, 'dashboard header exists');
    const header = dashboard.slice(headerStart, headerEnd);

    assert.match(header, /\$\{renderInstanceSelector\(\)\}/u);
    const selectorStart = dashboard.indexOf('function renderInstanceSelector(): string {');
    const selectorEnd = dashboard.indexOf('function isSelectionChanged(', selectorStart);
    assert.ok(selectorStart >= 0 && selectorEnd > selectorStart, 'instance selector renderer exists');
    assert.match(dashboard.slice(selectorStart, selectorEnd), /instance-picker[\s\S]*id="instanceSelect"/u);
    assert.match(header, /class="brand-icon"/u);
    assert.match(header, /class="brand"><h1>.*t\('title'\).*t\('subtitle'\)/u);
    assert.match(header, /class="top-status">\$\{renderIntegrationSummary\(r\)\}<\/div>/u);
    assert.doesNotMatch(header, /top-finding-count|r\.count|t\('found'\)/u, 'finding count is absent');
    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.doesNotMatch(styles, /\.top-finding-count/u, 'finding count styles are absent');
    assert.doesNotMatch(header, /data-action="export"/u, 'the duplicate header export action is absent');
    const findingsStart = dashboard.indexOf('function renderFindings(): string {');
    const findingsEnd = dashboard.indexOf('function renderFindingList(', findingsStart);
    assert.ok(findingsStart >= 0 && findingsEnd > findingsStart, 'Findings renderer exists');
    assert.match(
        dashboard.slice(findingsStart, findingsEnd),
        /data-action="export"/u,
        'findings export remains available',
    );
    assert.match(dashboard, /instances = \(await connection\.getAdapterInstances\('refcheck', true\)\)\.filter/u);
    assert.match(dashboard, /connection\.sendTo<Envelope<T>>\(target, 'refcheck'/u);
});

void test('alias deletion preparation exposes an indeterminate status and clears it on every outcome', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    assert.match(dashboard, /aliasDeletionPreparing \? renderAliasWaitDialog\(\)/u);
    const dialog = dashboard.slice(
        dashboard.indexOf('function renderAliasWaitDialog()'),
        dashboard.indexOf('function renderAliasDeletionDialog()'),
    );
    assert.match(dialog, /role="dialog" aria-modal="true" aria-labelledby="aliasWaitTitle" tabindex="-1"/u);
    assert.match(dialog, /<progress aria-label="\$\{esc\(label\)\}"><\/progress>/u);
    assert.match(dialog, /t\('aliasBatchPreparing'\)/u);
    assert.match(dashboard, /event.key === 'Tab' \|\| event.key === 'Escape'[\s\S]*?aliasWaitDialog'\)\?\.focus\(\)/u);
    const single = dashboard.slice(
        dashboard.indexOf('async function removeAliasObjectWithConfirmation'),
        dashboard.indexOf('async function openAliasPicker'),
    );
    assert.match(
        single,
        /clearAliasDeletionSelection\(\);[\s\S]*?aliasDeletionSelection\.add\(finding\.key\);[\s\S]*?await prepareAliasDeletionBatch\(\);/u,
    );
    assert.doesNotMatch(single, /send\('removeAlias'/u);
    const preparation = dashboard.slice(
        dashboard.indexOf('async function prepareAliasDeletionBatch()'),
        dashboard.indexOf('async function confirmAliasDeletionBatch()'),
    );
    assert.match(preparation, /aliasDeletionPreparing = true;[\s\S]*await send<AliasDeletionBatchPreparation>/u);
    assert.match(preparation, /if \(!isCurrent\(\)\) \{\s*await send\('cancelAliasDeletion'/u);
    assert.match(preparation, /catch \(error\) \{\s*if \(!isCurrent\(\)\) \{\s*return;/u);
    assert.match(
        preparation,
        /finally \{\s*aliasDeletionPreparing = false;\s*aliasDeletionBusy = false;\s*render\(\);/u,
    );
});

void test('Findings page explains checkbox selection for eligible aliases only', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const findingsStart = dashboard.indexOf('function renderFindings(): string {');
    const listStart = dashboard.indexOf('function renderFindingList(', findingsStart);
    const listEnd = dashboard.indexOf('function renderHistory()', listStart);
    assert.ok(findingsStart >= 0 && listStart > findingsStart && listEnd > listStart, 'Findings renderers exist');

    const findingsRenderer = dashboard.slice(findingsStart, listStart);
    const listRenderer = dashboard.slice(listStart, listEnd);
    assert.match(
        findingsRenderer,
        /\$\{selectedCount \? `<button class="button button-danger alias-batch-review" data-action="prepareAliasDeletion" \$\{currentStatus\.running \|\| aliasDeletionBusy \? 'disabled' : ''\}>\$\{esc\(aliasDeletionBusy \? t\('aliasBatchPreparing'\) : t\('aliasBatchPrepare'\)\)\}<\/button>` : ''\}/u,
    );
    for (const [action, label] of [
        ['selectFilteredAliasFindings', 'aliasBatchSelectAll'],
        ['clearAliasDeletionSelection', 'aliasBatchClear'],
    ]) {
        const button = findingsRenderer.match(
            new RegExp(`<button[^>]*data-action="${action}"[^>]*>.*?</button>`, 'u'),
        )?.[0];
        assert.ok(button, `${action} exists`);
        assert.ok(button.includes(`title="\${esc(t('${label}'))}"`));
        assert.ok(button.includes(`aria-label="\${esc(t('${label}'))}"`));
        assert.doesNotMatch(button, /<span aria-hidden="true">/u, `${action} is compact`);
        assert.match(button, /<svg [^>]*aria-hidden="true"/u);
    }
    assert.doesNotMatch(findingsRenderer, /selectVisibleAliasFindings/u);
    assert.match(dashboard, /result\.eligibleKeys\.slice\(0, 25\)/u);
    assert.match(dashboard, /result\.eligibleCount > 25[\s\S]*?aliasBatchFirst25Selected/u);
    assert.match(
        findingsRenderer,
        /class="alias-batch-instruction">\$\{esc\(t\('aliasBatchSelectHint'\)\)\}/u,
        'the selection instructions are visible above the action controls',
    );
    assert.match(listRenderer, /const selectable = activeView === 'findings' && aliasBatchDeletable\(f\);/u);
    assert.match(listRenderer, /id="alias-batch-finding-\$\{esc\(f\.key\)\}"/u);
    assert.match(dashboard, /replacement\?\.focus\(\{ preventScroll: true \}\)/u);
    assert.match(listRenderer, /data-action="toggleAliasDeletionFinding"/u);
    assert.match(listRenderer, /aria-label="\$\{esc\(t\('aliasBatchSelectOne'\)\)\}: \$\{esc\(name\)\}"/u);
    assert.match(listRenderer, /aliasDeletionSelection\.size >= 25 \? 'disabled' : ''/u);
    assert.match(dashboard, /aliasDeletionSelection\.size < 25/u);
});

void test('alias batch confirmation displays the count and requires risk acknowledgement without count entry', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('function renderAliasDeletionDialog');
    const end = dashboard.indexOf('function renderFindings()', start);
    assert.ok(start >= 0 && end > start);
    const dialog = dashboard.slice(start, end);
    assert.match(dialog, /<strong>\$\{preparation\.count\}<\/strong>/u);
    assert.match(dialog, /aliasDeletionRiskAcknowledged/u);
    assert.match(dialog, /aliasBatchBackupPreview/u);
    for (const [reason, key] of [
        ['inbound-references-changed', 'aliasBatchReferencesChanged'],
        ['batch-stopped-after-reference-change', 'aliasBatchStoppedAfterReferenceChange'],
        ['inbound-reference-check-failed', 'aliasBatchReferenceCheckFailed'],
    ]) {
        assert.ok(dialog.includes(`'${reason}': '${key}'`));
    }
    assert.match(dialog, /Object\.hasOwn\(reasonKeys, outcome\.reason\)/u);
    assert.match(dialog, /esc\(t\(reasonKeys\[outcome\.reason\]\)\)/u);
    assert.doesNotMatch(dialog, /t\('cancel'\)/u);
    assert.match(dashboard, /alias-deletion-2026-11-29_12-34-56\.json/u);
    assert.doesNotMatch(dialog, /aliasBatchCount|aliasDeletionConfirmedCount/u);
    const confirmStart = dashboard.indexOf('async function confirmAliasDeletionBatch()');
    const confirmEnd = dashboard.indexOf('async function downloadAliasDeletionBackup()', confirmStart);
    assert.ok(confirmStart >= 0 && confirmEnd > confirmStart);
    const confirm = dashboard.slice(confirmStart, confirmEnd);
    assert.match(confirm, /!aliasDeletionRiskAcknowledged/u);
    assert.match(confirm, /confirmedCount: preparation\.count/u);
    assert.match(confirm, /riskAcknowledged: true/u);
});

void test('all dashboard tabs use a common page header with view-specific actions and content', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const navStart = dashboard.indexOf('<nav class="nav"');
    const navEnd = dashboard.indexOf('</nav>', navStart);
    assert.notEqual(navStart, -1, 'navigation exists');
    assert.notEqual(navEnd, -1, 'navigation closes');
    const navigation = dashboard.slice(navStart, navEnd);
    assert.match(dashboard, /let activeView = 'findings';/);
    assert.doesNotMatch(navigation, /dashboard|Overview/u);
    for (const [view, label] of [
        ['findings', 'referenceIssuesTab'],
        ['targetUsage', 'targetUsage'],
        ['referenceSearch', 'referenceSearch'],
        ['history', 'history'],
    ]) {
        assert.match(navigation, new RegExp(`\\['${view}', '${label}'\\]`));
    }
    assert.doesNotMatch(navigation, /\['findings', 'findings'\]/u);
    assert.doesNotMatch(dashboard, /renderDashboard|activeView === 'dashboard'/);

    const renderStart = dashboard.indexOf('function render(): void {');
    const renderEnd = dashboard.indexOf('function renderScanSummary(): string {', renderStart);
    const renderer = dashboard.slice(renderStart, renderEnd);
    assert.match(
        renderer,
        /class="top-status">\$\{renderIntegrationSummary\(r\)\}/,
        "the integration pill is the header's only status indicator",
    );
    const tabEnd = renderer.indexOf('</nav>');
    const actionSlot = renderer.indexOf("${activeView === 'scanSettings' ?", tabEnd);
    const pageSlot = renderer.indexOf("${activeView === 'findings' ? renderFindings()", actionSlot);
    assert.ok(tabEnd >= 0 && actionSlot > tabEnd && pageSlot > actionSlot, 'page action area follows the tabs');
    assert.match(
        renderer,
        /activeView === 'findings' \? renderScanSummary\(\) : activeView === 'targetUsage' \? renderTargetUsageActionBar\(\) : activeView === 'referenceSearch' \? renderReferenceSearchActionBar\(\) : renderHistoryActionBar\(\)/,
        'each view routes to a page header',
    );
    assert.match(
        renderer,
        /activeView === 'findings' \? renderFindings\(\) : activeView === 'targetUsage' \? renderTargetUsage\(\) : activeView === 'referenceSearch' \? renderReferenceSearch\(\) : activeView === 'history' \? renderHistory\(\) : renderScanSettings\(\)/,
        'each view retains its own page content',
    );

    const scanSummaryStart = dashboard.indexOf('function renderScanSummary(): string {');
    const integrationSummaryStart = dashboard.indexOf('function renderIntegrationSummary(', scanSummaryStart);
    const integrationSummaryEnd = dashboard.indexOf('function renderTargetUsageActionBar(', integrationSummaryStart);
    const targetActionEnd = dashboard.indexOf('function targetUsageLocation(', integrationSummaryEnd);
    const referenceActionStart = dashboard.indexOf('function renderReferenceSearchActionBar(');
    const referenceSearchStart = dashboard.indexOf('function renderReferenceSearch(): string {', referenceActionStart);
    const referenceSearchEnd = dashboard.indexOf('function render(): void {', referenceSearchStart);
    const historyActionStart = dashboard.indexOf('function renderHistoryActionBar(): string {');
    const historyContentStart = dashboard.indexOf('function renderHistory(): string {', historyActionStart);
    const historyContentEnd = dashboard.indexOf('function sourceLineAvailable(', historyContentStart);
    const scanSummary = dashboard.slice(scanSummaryStart, integrationSummaryStart);
    const integrationSummary = dashboard.slice(integrationSummaryStart, integrationSummaryEnd);
    const targetAction = dashboard.slice(integrationSummaryEnd, targetActionEnd);
    const referenceAction = dashboard.slice(referenceActionStart, referenceSearchStart);
    const referenceSearch = dashboard.slice(referenceSearchStart, referenceSearchEnd);
    const historyAction = dashboard.slice(historyActionStart, historyContentStart);
    const historyContent = dashboard.slice(historyContentStart, historyContentEnd);
    for (const [view, header] of [
        ['Reference issues', scanSummary],
        ['Custom data points', targetAction],
        ['Reference search', referenceAction],
        ['History', historyAction],
    ]) {
        assert.match(header, /<section class="page-action-bar(?:\s[^"]*)?"/u, `${view} uses the shared tile`);
        assert.match(header, /<h2/u, `${view} has a title`);
        assert.match(header, /<p class="muted">/u, `${view} has an introduction`);
    }
    assert.match(scanSummary, /t\('referenceIssuesTab'\)/);
    assert.match(scanSummary, /date\(report\.finishedAt\)/, 'scan date remains visible');
    assert.doesNotMatch(
        scanSummary,
        /t\('checkedSources'\)|report\?\.sources\.length/,
        'source count stays out of the header',
    );
    assert.doesNotMatch(scanSummary, /coverageBadge\(report\.coverage\)/, 'coverage stays out of the header');
    assert.match(scanSummary, /currentStatus\.lastError/, 'scan errors remain visible');
    assert.match(scanSummary, /class="progress"/, 'active scans keep their progress indicator');
    assert.doesNotMatch(scanSummary, /class="hero/u, 'the scan tile uses the shared light design');
    assert.match(scanSummary, /data-action="start"/);
    assert.match(integrationSummary, /integrationStatusCounts\(report\.sources\)/);
    assert.match(integrationSummary, /class="integration-count-pill"/u, 'integration status pill remains visible');
    assert.match(integrationSummary, /report\.sources\s*\.map\(source => \{/u, 'tooltip rows include every source');
    assert.doesNotMatch(integrationSummary, /report\.sources\s*\.filter/u, 'tooltip rows are not filtered by coverage');
    assert.match(integrationSummary, /aria-describedby="integrationStatusDetails"/);
    assert.match(integrationSummary, /source\.diagnostics/);
    assert.match(integrationSummary, /formatCoverageDiagnostic/);
    assert.match(targetAction, /data-action="targetUsage"/);
    assert.match(referenceAction, /data-action="referenceSearch"/);
    assert.doesNotMatch(referenceSearch, /data-action="referenceSearch"/);
    assert.match(referenceSearch, /reference-search-card/);
    assert.match(historyAction, /t\('historyIntro'\)/);
    assert.doesNotMatch(historyAction, /<button|data-action=/u, 'history comparison actions stay in the page content');
    assert.match(historyContent, /id="historyCompareFrom"/);
    assert.match(historyContent, /id="historyCompareTo"/);
    assert.match(historyContent, /data-action="compareScans"/);
    assert.equal((historyContent.match(/data-action="compareScans"/gu) ?? []).length, 1);

    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.match(styles, /\.integration-summary:hover \.integration-summary-details/);
    assert.match(styles, /\.integration-summary:focus-within \.integration-summary-details/);
    assert.match(styles, /\.integration-summary:focus-visible/);
    assert.match(styles, /\.scan-summary-meta\s*\{[^}]*flex-wrap:\s*wrap/s);
    assert.doesNotMatch(styles, /\.scan-summary\s*\{[^}]*grid-template-columns/s);
    assert.match(styles, /\.page-action-bar\s*\{[^}]*align-items:\s*flex-start;[^}]*flex-direction:\s*column/s);
    assert.match(styles, /\.page-action-bar\s*\{[^}]*background:\s*var\(--surface\)/s);
    assert.match(styles, /\.page-action-bar > div\s*\{[^}]*width:\s*100%/s);
    assert.match(styles, /\.page-action-bar \.button\s*\{[^}]*align-self:\s*flex-start/s);
    assert.doesNotMatch(styles, /\.page-action-bar \.button\s*\{[^}]*width:\s*100%/s);
});

void test('saving scan settings preserves edits made while the request is pending', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('async function saveScanSettings(): Promise<void> {');
    const end = dashboard.indexOf('async function action(', start);
    assert.ok(start >= 0 && end > start);
    let resolve!: () => void;
    let sent: { scope: { excludedInstances: string[] } } | undefined;
    const context = {
        scanSettings: { scope: { excludedInstances: ['javascript.0'], excludedScripts: {}, includedScripts: {} } },
        scanSettingsSaving: false,
        scanSettingsQueue: [],
        scanSettingsIdle: Promise.resolve(),
        scanSettingsMessage: '',
        selected: 'refcheck.0',
        structuredClone,
        send: (_action: string, args: typeof sent) => {
            sent = args;
            return new Promise<void>(done => (resolve = done));
        },
        t: (key: string) => key,
        render: () => undefined,
    };
    runInNewContext(ts.transpile(dashboard.slice(start, end)), context);
    const save = (context as typeof context & { saveScanSettings(): Promise<void> }).saveScanSettings();
    context.scanSettings.scope.excludedInstances = [];
    assert.deepEqual(sent?.scope.excludedInstances, ['javascript.0']);
    resolve();
    await save;
    assert.deepEqual(context.scanSettings.scope.excludedInstances, []);
    assert.equal(context.scanSettingsMessage, '');
    assert.equal(context.scanSettingsSaving, false);
});

void test('a second save during a pending scan settings request saves the latest edits', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('async function saveScanSettings(): Promise<void> {');
    const end = dashboard.indexOf('async function action(', start);
    assert.ok(start >= 0 && end > start);
    const requests: { scope: { excludedInstances: string[] }; resolve: () => void }[] = [];
    const context = {
        scanSettings: { scope: { excludedInstances: ['javascript.0'], excludedScripts: {}, includedScripts: {} } },
        scanSettingsSaving: false,
        scanSettingsQueue: [],
        scanSettingsIdle: Promise.resolve(),
        scanSettingsMessage: '',
        selected: 'refcheck.0',
        structuredClone,
        send: (_action: string, args: { scope: { excludedInstances: string[] } }) =>
            new Promise<void>(resolve => requests.push({ scope: args.scope, resolve })),
        t: (key: string) => key,
        render: () => undefined,
    };
    runInNewContext(ts.transpile(dashboard.slice(start, end)), context);
    const save = (context as typeof context & { saveScanSettings(): Promise<void> }).saveScanSettings;
    const first = save();
    context.scanSettings = { scope: { excludedInstances: [], excludedScripts: {}, includedScripts: {} } };
    await save();
    assert.equal(requests.length, 1);
    requests[0].resolve();
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(requests.length, 2);
    assert.deepEqual(requests[1].scope.excludedInstances, []);
    requests[1].resolve();
    await first;
    assert.equal(context.scanSettingsMessage, 'scanSettingsSaved');
});

void test('reloading scan settings waits until the pending save completes', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('async function loadScanSettings(): Promise<void> {');
    const end = dashboard.indexOf('type ScriptTree', start);
    assert.ok(start >= 0 && end > start);
    let markIdle!: () => void;
    let reads = 0;
    const context = {
        selected: 'refcheck.0',
        scanSettings: undefined,
        scanSettingsIdle: new Promise<void>(resolve => (markIdle = resolve)),
        scanSettingsMessage: '',
        activeView: 'scanSettings',
        send: async () => {
            reads++;
            return { scope: { excludedInstances: ['javascript.0'], excludedScripts: {} } };
        },
        render: () => undefined,
    };
    runInNewContext(ts.transpile(dashboard.slice(start, end)), context);
    const loading = (context as typeof context & { loadScanSettings(): Promise<void> }).loadScanSettings();
    assert.equal(reads, 0);
    markIdle();
    await loading;
    assert.equal(reads, 1);
});

void test('Text2Command finding locations show only the rule name or the global setting label', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('function locationLabel(');
    const end = dashboard.indexOf('function compareFindings(', start);
    assert.ok(start >= 0 && end > start, 'finding location helpers exist');
    const detailLocation = runInNewContext(`${ts.transpile(dashboard.slice(start, end))}\nfindingDetailLocation`, {
        t: (key: string) => (key === 'text2commandGlobalSetting' ? 'Globale Einstellung' : key),
    }) as (finding: {
        sourceId: string;
        kind: string;
        location: { objectId: string; label?: string; path: readonly (string | number)[] };
    }) => string;

    const location = { objectId: 'system.adapter.text2command.0', path: ['native', 'rules', 0, 'args', 0] };
    const ruleFinding = { sourceId: 'text2command', kind: 'command-argument', location };
    assert.equal(detailLocation({ ...ruleFinding, location: { ...location, label: 'Türöffner' } }), 'Türöffner');
    assert.equal(detailLocation(ruleFinding), '—');
    assert.equal(
        detailLocation({
            ...ruleFinding,
            kind: 'speech-output',
            location: { ...location, path: ['native', 'sayitInstance'], label: 'Old, unrelated rule names' },
        }),
        'Globale Einstellung',
    );
});

void test('scene finding details show nested folders and names without technical IDs or member paths', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const helperStart = dashboard.indexOf('function locationLabel(');
    const helperEnd = dashboard.indexOf('function compareFindings(', helperStart);
    assert.ok(helperStart >= 0 && helperEnd > helperStart, 'finding location helpers exist');
    const detailLocation = runInNewContext(
        `${ts.transpile(dashboard.slice(helperStart, helperEnd))}\nfindingDetailLocation`,
        { t: (key: string) => key, formatJavaScriptScriptPath: () => undefined },
    ) as (finding: {
        sourceId: string;
        instanceId: string;
        location: {
            objectId?: string;
            label?: string;
            path?: readonly (string | number)[];
            project?: string;
            view?: string;
            widget?: string;
            file?: string;
            line?: number;
            column?: number;
        };
    }) => string;

    const memberPath = ['native', 'members', 0, 'id'];
    const nested = detailLocation({
        sourceId: 'scenes',
        instanceId: 'scenes.0',
        location: {
            objectId: 'scene.0.house.groundfloor.living-room',
            label: 'Living room',
            path: memberPath,
            project: 'technical-project',
            view: 'technical-view',
            widget: 'technical-widget',
            file: 'technical-file',
            line: 42,
            column: 7,
        },
    });
    assert.equal(nested, 'house / groundfloor / Living room');
    assert.doesNotMatch(nested, /scene\.0|living-room|native|members/u);

    const noFolder = detailLocation({
        sourceId: 'scenes',
        instanceId: 'scenes.0',
        location: {
            objectId: 'scene.0.hall',
            label: 'Hall',
            path: memberPath,
            project: 'technical-project',
            view: 'technical-view',
            file: 'technical-file',
            line: 42,
        },
    });
    assert.equal(noFolder, 'Hall');
    assert.doesNotMatch(noFolder, /scene\.0|native|members|technical/u);

    const unnamedScene = detailLocation({
        sourceId: 'scenes',
        instanceId: 'scenes.0',
        location: { objectId: 'scene.0.unnamed', file: 'technical-file' },
    });
    assert.equal(unnamedScene, '—');

    const modalStart = dashboard.indexOf('function renderModal(');
    const modalEnd = dashboard.indexOf('function bind():', modalStart);
    assert.ok(modalStart >= 0 && modalEnd > modalStart, 'finding details modal renderer exists');
    assert.match(dashboard.slice(modalStart, modalEnd), /const location = findingDetailLocation\(f\);/u);
});

void test('finding rows keep aligned columns and finding details are emphasized', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const rowStart = dashboard.indexOf('function renderFindingList(');
    const rowEnd = dashboard.indexOf('function renderHistoryActionBar()', rowStart);
    const rowRenderer = dashboard.slice(rowStart, rowEnd);
    assert.match(rowRenderer, /const unconfiguredAlias = f\.kind === 'alias-target-unconfigured';/);
    assert.match(rowRenderer, /class="alias-batch-checkbox"/);
    assert.match(rowRenderer, /class="alias-batch-checkbox-placeholder"/);
    assert.match(rowRenderer, /class="finding-select-row"/);
    assert.match(rowRenderer, /f\.stale \? ' finding-row-stale'/u);
    assert.match(rowRenderer, /f\.stale \? ` · \$\{t\('stale'\)\}`/u);
    assert.ok(
        rowRenderer.includes("${unconfiguredAlias ? ' finding-row-alias-unconfigured' : ''}\""),
        'the unconfigured alias row receives its inline layout',
    );
    assert.ok(
        rowRenderer.includes(
            "class=\"badge finding-outcome ${severity}${unconfiguredAlias ? ' alias-without-target' : ''}\"",
        ),
        'the unconfigured alias badge retains its marker',
    );

    const modalStart = dashboard.indexOf('function renderModal(');
    const modalEnd = dashboard.indexOf('function bind():', modalStart);
    const modal = dashboard.slice(modalStart, modalEnd);
    assert.match(modal, /<h2 id="detailTitle"/u);

    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.doesNotMatch(styles, /\.finding-row-alias-unconfigured\s*\{/);
    assert.doesNotMatch(styles, /\.finding-outcome\.alias-without-target\s*\{/);
    assert.match(styles, /\.finding-select-row\s*\{[^}]*grid-template-columns:\s*2rem minmax\(0, 1fr\)/s);
    assert.match(
        styles,
        /\.finding-row\s*\{[^}]*grid-template-columns:\s*minmax\(0, 1fr\) minmax\(7rem, 0\.4fr\) 10rem/s,
    );
    const containerStart = styles.indexOf('@container (max-width: 28rem)');
    const containerEnd = styles.indexOf('.toolbar', containerStart);
    const narrowStyles = styles.slice(containerStart, containerEnd);
    assert.match(narrowStyles, /\.finding-row\s*\{\s*grid-template-columns: minmax\(0, 1fr\) minmax\(0, 1fr\);/);
    assert.match(narrowStyles, /\.finding-content\s*\{\s*grid-column: 1 \/ -1;/);
    assert.match(styles, /\.finding-dialog h2\s*\{\s*font-size:\s*22px;/);
});

void test('finding-details modal status badge shares the title row and preserves the close button', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const modalStart = dashboard.indexOf('function renderModal(');
    const modalEnd = dashboard.indexOf('function bind():', modalStart);
    assert.ok(modalStart >= 0 && modalEnd > modalStart, 'finding details modal renderer exists');
    const modal = dashboard.slice(modalStart, modalEnd);
    const headerStart = modal.indexOf('<div class="dialog-header finding-dialog-header">');
    const closeIndex = modal.indexOf('class="close"', headerStart);
    const headerEnd = modal.indexOf('</div>', closeIndex);
    assert.ok(headerStart >= 0 && headerEnd > closeIndex, 'finding details header exists');
    const header = modal.slice(headerStart, headerEnd);
    const titleIndex = header.indexOf('<h2 id="detailTitle">');
    const statusIndex = header.indexOf('class="badge finding-dialog-status ');
    const headerCloseIndex = header.indexOf('class="close"');
    assert.ok(
        titleIndex >= 0 && titleIndex < statusIndex && statusIndex < headerCloseIndex,
        'title, status badge, and close button share the header row in order',
    );
    assert.match(header, /<h2 id="detailTitle">\$\{esc\(t\('details'\)\)\}<\/h2>/u);
    assert.match(
        header,
        /<div class="badge finding-dialog-status \$\{f\.outcome === 'missing' \? 'bad' : 'warn'\}">\$\{esc\(findingLabel\(f\)\)\}<\/div>/u,
    );
    assert.match(header, /<button class="close" data-action="close"/u);

    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.match(
        styles,
        /\.finding-dialog-header\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0, 1fr\) max-content max-content;\s*align-items:\s*center;/,
    );
    assert.match(styles, /\.finding-dialog-header > h2\s*\{[^}]*min-width:\s*0;[^}]*overflow-wrap:\s*anywhere;/s);
    assert.match(styles, /\.finding-dialog-status\s*\{\s*white-space:\s*nowrap;/);
    assert.match(styles, /\.finding-dialog h2\s*\{\s*font-size:\s*22px;/);
});

void test('custom data point reference search action stays hidden while loading and sits with the page controls', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const renderStart = dashboard.indexOf('function renderTargetUsageDialog(): string {');
    const renderEnd = dashboard.indexOf('function renderOutcomeFilter(): string {', renderStart);
    const source = dashboard.slice(renderStart, renderEnd);
    const context = {
        targetUsageDetailResponse: {
            reportId: 'report-1',
            maxOffset: 200_000,
            referenceCount: 1,
            references: [],
            sources: [],
            coverage: 'complete',
            diagnostics: [],
        },
        targetUsageDetailTarget: 'alias.0.target',
        targetUsageDetailPage: 0,
        TARGET_USAGE_REFERENCE_PAGE_SIZE: 50,
        targetUsageDetailLoading: true,
        targetUsageDetailError: '',
        targetUsageReport: { items: [{ targetId: 'alias.0.target', referenceCount: 1 }] },
        esc: String,
        t: String,
        coverageBadge: () => '',
    };
    runInNewContext(ts.transpile(source), context);
    const render = (context as typeof context & { renderTargetUsageDialog(): string }).renderTargetUsageDialog;

    let html = render();
    assert.doesNotMatch(html, /data-action="targetUsageReferenceSearch"/);
    context.targetUsageDetailLoading = false;
    html = render();
    assert.doesNotMatch(html, /targetUsageGraphToggle|targetUsageGraphShow|Abhängigkeitsdiagramm anzeigen/);
    const headerEnd = html.indexOf('</div>', html.indexOf('class="dialog-header target-usage-dialog-header"'));
    assert.doesNotMatch(html.slice(0, headerEnd), /data-action="targetUsageReferenceSearch"/);

    const paginationStart = html.indexOf('<div class="card-heading target-usage-reference-pagination"');
    const paginationEnd = html.indexOf('</div></div>', paginationStart);
    const pagination = html.slice(paginationStart, paginationEnd);
    assert.ok(paginationStart >= 0 && paginationEnd > paginationStart, 'pagination row exists');
    assert.match(pagination, /data-action="targetUsageReferencePage" data-page="-1"/);
    assert.match(pagination, /data-action="targetUsageReferencePage" data-page="1"/);
    assert.match(pagination, /data-action="targetUsageReferenceSearch"/);

    context.targetUsageDetailResponse = {
        reportId: 'report-1',
        maxOffset: 200_000,
        referenceCount: 1_000_000,
        references: [],
        sources: [],
        coverage: 'complete',
        diagnostics: [],
    };
    context.targetUsageDetailPage = 4_000;
    html = render();
    assert.match(html, /4001\/4001/);
    const nextPageButton = html.match(/<button[^>]*data-action="targetUsageReferencePage"[^>]*data-page="1"[^>]*>/);
    assert.ok(nextPageButton);
    assert.match(nextPageButton[0], /disabled/);

    context.targetUsageDetailResponse = {
        reportId: 'report-1',
        maxOffset: 200_000,
        referenceCount: 0,
        references: [],
        sources: [],
        coverage: 'complete',
        diagnostics: [],
    };
    html = render();
    assert.doesNotMatch(html, /data-action="targetUsageReferenceSearch"/);
    const styles = readFileSync(join(process.cwd(), 'admin', 'dashboard.css'), 'utf8');
    assert.match(styles, /\.target-usage-reference-controls\s*\{[^}]*display:\s*flex;[^}]*align-items:\s*center;/s);
});

void test('Reference search exposes the Admin object list and selection does not run the search', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const picker = readFileSync(join(process.cwd(), 'src-admin', 'alias-picker.ts'), 'utf8');
    const referenceSearchStart = dashboard.indexOf('function renderReferenceSearch(): string {');
    const referenceSearchEnd = dashboard.indexOf('function render(): void {', referenceSearchStart);
    const referenceSearch = dashboard.slice(referenceSearchStart, referenceSearchEnd);
    assert.ok(
        referenceSearchStart >= 0 && referenceSearchEnd > referenceSearchStart,
        'Reference search renderer exists',
    );
    assert.match(
        referenceSearch,
        /class="reference-target-picker"[\s\S]*data-action="referenceBrowse"[\s\S]*aria-haspopup="dialog"/u,
    );
    assert.match(
        referenceSearch,
        /id="referenceTarget" type="search"/u,
        'manual exact-ID or prefix input remains available',
    );
    assert.match(
        referenceSearch,
        /REFERENCE_OBJECT_TYPES\.map/u,
        'the suggestion object-type filter remains available',
    );
    const suggestionsStart = dashboard.indexOf('function scheduleReferenceSuggestions(): void {');
    const suggestionsEnd = dashboard.indexOf('function scheduleReferencePage(): void {', suggestionsStart);
    const suggestions = dashboard.slice(suggestionsStart, suggestionsEnd);
    assert.match(suggestions, /const prefix = referenceTargetQuery\.trim\(\)/u);
    assert.match(suggestions, /const objectType = referenceObjectType/u);
    assert.match(suggestions, /send<ReferenceSuggestions>\('referenceSuggestions', \{ prefix, objectType \}\)/u);

    const browseStart = dashboard.indexOf("if (name === 'referenceBrowse') {");
    const browseEnd = dashboard.indexOf("if (name === 'referenceBack'", browseStart);
    const browseAction = dashboard.slice(browseStart, browseEnd);
    assert.ok(browseStart >= 0 && browseEnd > browseStart, 'object browse action exists');
    assert.match(browseAction, /openAdminObjectPicker\(/u);
    assert.match(browseAction, /types: REFERENCE_PICKER_TYPES/u);
    assert.match(
        browseAction,
        /filters: referenceTargetQuery\.trim\(\) \? \{ id: `\$\{referenceTargetQuery\.trim\(\)\}\*` \} : undefined/u,
        'the current prefix narrows the Admin object list without requiring an exact ID',
    );
    assert.match(browseAction, /onSelect: selectReferenceTarget/u);
    assert.doesNotMatch(
        browseAction,
        /loadReferenceSearch\s*\(/u,
        'opening or choosing from the picker does not search',
    );

    const selectStart = dashboard.indexOf('function selectReferenceTarget(');
    const selectEnd = dashboard.indexOf('function scheduleReferenceSuggestions(', selectStart);
    const selectTarget = dashboard.slice(selectStart, selectEnd);
    assert.match(selectTarget, /referenceTargetQuery = objectId/u);
    assert.doesNotMatch(selectTarget, /loadReferenceSearch\s*\(|scheduleReferenceSuggestions\s*\(/u);
    assert.match(picker, /createElement\(DialogSelectID/u, 'selection uses the existing Admin object picker');
    assert.match(picker, /types: options\.types/u);
});

void test('dependency graph zoom preserves the page scroll position', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const zoomStart = dashboard.indexOf(
        "if (name === 'referenceZoomIn' || name === 'referenceZoomOut' || name === 'referenceZoomFit') {",
    );
    const zoomEnd = dashboard.indexOf("if (name === 'referenceSearch')", zoomStart);
    assert.ok(zoomStart >= 0 && zoomEnd > zoomStart, 'dependency graph zoom action exists');
    const zoomAction = dashboard.slice(zoomStart, zoomEnd);

    assert.match(zoomAction, /renderPreservingPageScroll\(render, window\);/u);
    assert.doesNotMatch(zoomAction, /\brender\(\);/u);
});

void test('review filters preserve confirmed references as a selectable result', () => {
    assert.equal(targetUsageFilterMatches('used', 'review'), false);
    assert.equal(targetUsageFilterMatches('not-referenced', 'review'), true);
    assert.equal(targetUsageFilterMatches('unknown', 'review'), true);
    assert.equal(targetUsageFilterMatches('used', 'used'), true);
    assert.equal(targetUsageFilterMatches('not-referenced', 'used'), false);
    assert.equal(targetUsageFilterMatches('unknown', 'unknown'), true);
});

void test('custom data point results render bounded server pages and filtered totals', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const source = dashboard.slice(
        dashboard.indexOf('function renderTargetUsage(): string {'),
        dashboard.indexOf('function renderTargetUsageDialog('),
    );
    const items = Array.from({ length: 101 }, (_, index) => ({
        targetId: `state.${index}`,
        family: 'alias',
        status: index === 100 ? 'used' : 'not-referenced',
        references: [],
        referenceCount: 0,
    }));
    const family = { diagnostics: [], coverage: 'complete' };
    const counts = { used: 1, notReferenced: 100, unknown: 0 };
    const context = {
        targetUsageReport: {
            reportId: 'report-1',
            offset: 0,
            limit: 50,
            total: 101,
            matchedTotal: 101,
            counts,
            items: items.slice(0, 50),
            families: { alias: family, 'user-data': family, 'custom-data': family },
            sources: [],
            diagnostics: [],
            coverage: 'complete',
        },
        targetUsageQuery: '',
        targetUsageStatus: 'review',
        targetUsagePage: 0,
        TARGET_USAGE_PAGE_SIZE: 50,
        currentStatus: { running: false },
        targetUsageError: '',
        targetUsageLoading: false,
        esc: String,
        t: String,
        coverageBadge: () => '',
    };
    runInNewContext(ts.transpile(source), context);
    const render = (context as typeof context & { renderTargetUsage(): string }).renderTargetUsage;
    let html = render();
    assert.equal((html.match(/data-action="targetUsageDetails"/gu) ?? []).length, 50);
    assert.match(html, /1-50 \/ 101/);
    assert.match(html, /data-action="targetUsageMore"/);
    assert.match(html, /<strong>1<\/strong><span>targetUsageUsed<\/span>/);

    context.targetUsageReport = { ...context.targetUsageReport, offset: 50, items: items.slice(50, 100) };
    context.targetUsagePage = 1;
    html = render();
    assert.equal((html.match(/data-action="targetUsageDetails"/gu) ?? []).length, 50);
    assert.match(html, /2\/3 · 51-100 \/ 101/);
    assert.match(html, /data-action="targetUsageMore"/);

    context.targetUsageReport = { ...context.targetUsageReport, offset: 100, items: items.slice(100) };
    context.targetUsagePage = 2;
    html = render();
    assert.equal((html.match(/data-action="targetUsageDetails"/gu) ?? []).length, 1);
    assert.match(html, /3\/3 · 101-101 \/ 101/);
    assert.doesNotMatch(html, /data-action="targetUsageMore"/);

    context.targetUsageReport = { ...context.targetUsageReport, offset: 0, matchedTotal: 1, items: items.slice(100) };
    context.targetUsageStatus = 'used';
    context.targetUsagePage = 0;
    html = render();
    assert.equal((html.match(/data-action="targetUsageDetails"/gu) ?? []).length, 1);
    assert.match(html, /state\.100/);
    assert.doesNotMatch(html, /data-action="targetUsageMore"/);
});

void test('custom data point page requests discard stale responses after a newer request', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('async function loadTargetUsagePage(page: number): Promise<void> {');
    const end = dashboard.indexOf('function scheduleTargetUsagePage(): void {', start);
    assert.ok(start >= 0 && end > start);
    const requests: { action: string; args: Record<string, unknown>; resolve: (value: unknown) => void }[] = [];
    const context = {
        targetUsageReport: { reportId: 'report-1', items: [{ targetId: 'initial' }], matchedTotal: 1 },
        targetUsagePage: 0,
        targetUsagePageTimer: undefined,
        targetUsageRevision: 0,
        targetUsageLoading: false,
        targetUsageError: '',
        targetUsageQuery: '',
        targetUsageStatus: 'review',
        selected: 'refcheck.0',
        TARGET_USAGE_PAGE_SIZE: 50,
        clearTimeout: () => undefined,
        render: () => undefined,
        t: (key: string) => key,
        send: (action: string, args: Record<string, unknown>) =>
            new Promise(resolve => requests.push({ action, args, resolve })),
    };
    runInNewContext(ts.transpile(dashboard.slice(start, end)), context);
    const loadPage = (context as typeof context & { loadTargetUsagePage(page: number): Promise<void> })
        .loadTargetUsagePage;
    const stale = loadPage(1);
    const current = loadPage(0);
    assert.deepEqual(
        requests.map(request => request.action),
        ['targetUsagePage', 'targetUsagePage'],
    );
    assert.equal(requests[0].args.offset, 50);
    assert.equal(requests[1].args.offset, 0);
    requests[1].resolve({ reportId: 'report-1', matchedTotal: 1, items: [{ targetId: 'current-page' }] });
    await current;
    requests[0].resolve({ reportId: 'report-1', matchedTotal: 2, items: [{ targetId: 'stale-page' }] });
    await stale;
    assert.equal(context.targetUsageReport.items[0].targetId, 'current-page');
});

void test('custom data point filter changes during the initial request load the current filtered page', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const pageStart = dashboard.indexOf('async function loadTargetUsagePage(page: number): Promise<void> {');
    const pageEnd = dashboard.indexOf(
        'async function loadTargetUsageReferences(page: number): Promise<void> {',
        pageStart,
    );
    const helperStart = dashboard.indexOf('async function checkTargetUsage(): Promise<void> {');
    const helperEnd = dashboard.indexOf('async function action(', helperStart);
    assert.ok(pageStart >= 0 && pageEnd > pageStart && helperStart >= 0 && helperEnd > helperStart);
    const pageRequests: Record<string, unknown>[] = [];
    let resolveInitial!: (value: unknown) => void;
    const initialRequest = new Promise<unknown>(resolve => {
        resolveInitial = resolve;
    });
    type TargetUsagePageReport = { reportId: string; items: { targetId: string }[]; matchedTotal: number };
    const context = {
        targetUsageReport: undefined as TargetUsagePageReport | undefined,
        targetUsagePage: 0,
        targetUsagePageTimer: undefined,
        targetUsageRevision: 0,
        targetUsageLoading: false,
        targetUsageError: '',
        targetUsageQuery: 'initial query',
        targetUsageStatus: 'review',
        selected: 'refcheck.0',
        TARGET_USAGE_PAGE_SIZE: 50,
        clearTimeout: () => undefined,
        render: () => undefined,
        t: (key: string) => key,
        send: (action: string, args: Record<string, unknown>) => {
            if (action === 'targetUsage') {
                assert.equal(args.query, 'initial query');
                assert.equal(args.status, 'review');
                return initialRequest;
            }
            pageRequests.push(args);
            return Promise.resolve({
                reportId: 'report-1',
                matchedTotal: 1,
                items: [{ targetId: 'latest-filter' }],
            });
        },
    };
    const source = `${dashboard.slice(pageStart, pageEnd)}\n${dashboard.slice(helperStart, helperEnd)}\nasync function runTargetUsage() { await checkTargetUsage(); }`;
    runInNewContext(ts.transpile(source), context);
    const runTargetUsage = (context as typeof context & { runTargetUsage(): Promise<void> }).runTargetUsage;
    const loadPage = (context as typeof context & { loadTargetUsagePage(page: number): Promise<void> })
        .loadTargetUsagePage;
    const schedulePage = (context as typeof context & { scheduleTargetUsagePage(): void }).scheduleTargetUsagePage;

    const pending = runTargetUsage();
    assert.equal(context.targetUsageLoading, true);
    context.targetUsageQuery = 'latest query';
    context.targetUsageStatus = 'used';
    await loadPage(0);
    schedulePage();
    assert.equal(context.targetUsageRevision, 1);
    assert.equal(context.targetUsageLoading, true);

    resolveInitial({ reportId: 'report-1', matchedTotal: 2, items: [{ targetId: 'initial-filter' }] });
    await pending;

    assert.equal(pageRequests.length, 1);
    assert.equal(pageRequests[0].reportId, 'report-1');
    assert.equal(pageRequests[0].offset, 0);
    assert.equal(pageRequests[0].query, 'latest query');
    assert.equal(pageRequests[0].status, 'used');
    assert.equal(context.targetUsageReport?.items[0].targetId, 'latest-filter');
    assert.equal(context.targetUsageLoading, false);
});

void test('custom data point results reset when a new saved scan starts', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf('async function refresh(): Promise<void> {');
    const end = dashboard.indexOf('function watchStatus(): void {', start);
    assert.ok(start >= 0 && end > start);
    const context = {
        selected: 'refcheck.0',
        statusRevision: 0,
        currentStatus: { running: false, scanId: 'scan-1', report: { id: 'report-1' } },
        targetUsageReport: { reportId: 'usage-1' },
        targetUsagePage: 2,
        targetUsagePageTimer: undefined,
        targetUsageRevision: 4,
        targetUsageLoading: true,
        targetUsageError: 'stale error',
        aliasDeletionDialog: undefined,
        activeView: 'targetUsage',
        errorMessage: '',
        send: async () => ({ running: true, scanId: 'scan-2', report: { id: 'report-1' } }),
        clearAliasDeletionSelection: () => undefined,
        closeAliasDeletionBatch: async () => undefined,
        clearTimeout: () => undefined,
        render: () => undefined,
        watchStatus: () => undefined,
    };
    runInNewContext(ts.transpile(dashboard.slice(start, end)), context);
    await (context as typeof context & { refresh(): Promise<void> }).refresh();
    assert.equal(context.targetUsageReport, undefined);
    assert.equal(context.targetUsagePage, 0);
    assert.equal(context.targetUsageLoading, false);
    assert.equal(context.targetUsageError, '');
    assert.equal(context.targetUsageRevision, 5);
});

void test('custom data point observer loads only visible current-view results and supports a manual fallback', async () => {
    const { runInNewContext } = await import('node:vm');
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const source = dashboard.slice(
        dashboard.indexOf('function bindFindingsObserver(): void {'),
        dashboard.indexOf('function render(): void {'),
    );
    let callback: ((entries: { isIntersecting: boolean }[]) => void) | undefined;
    let clicks = 0;
    const button = { isConnected: true, click: () => clicks++ };
    const context = {
        activeView: 'targetUsage',
        findingsAutoLoadBlocked: false,
        findingsObserver: undefined,
        app: { querySelector: (selector: string) => (selector === '[data-action="targetUsageMore"]' ? button : null) },
        IntersectionObserver: class {
            constructor(handler: typeof callback) {
                callback = handler;
            }
            observe(): void {}
        },
    };
    runInNewContext(ts.transpile(source), context);
    (context as typeof context & { bindFindingsObserver(): void }).bindFindingsObserver();
    assert.ok(callback);
    callback([{ isIntersecting: false }]);
    assert.equal(clicks, 0);
    callback([{ isIntersecting: true }]);
    assert.equal(clicks, 1);
    button.isConnected = false;
    callback([{ isIntersecting: true }]);
    context.activeView = 'findings';
    button.isConnected = true;
    callback([{ isIntersecting: true }]);
    assert.equal(clicks, 1);
    assert.match(dashboard, /if \(typeof IntersectionObserver === 'undefined'\)\s*\{\s*return;/u);
    assert.match(
        dashboard,
        /targetUsageQuery = \(e\.target as HTMLInputElement\)\.value;\s*scheduleTargetUsagePage\(\);/u,
    );
    assert.match(dashboard, /targetUsageStatus = value;\s*void loadTargetUsagePage\(0\);/u);
});

void test('preview candidate lookup shares findings filters and returns a bounded selection', () => {
    const dashboard = readFileSync(join(process.cwd(), 'src-admin', 'dashboard.ts'), 'utf8');
    const start = dashboard.indexOf("if (action === 'findings' || action === 'aliasDeletionCandidates')");
    const end = dashboard.indexOf("if (action === 'prepareAliasDeletion')", start);
    assert.ok(start >= 0 && end > start);
    const preview = dashboard.slice(start, end);
    assert.match(preview, /args\.reportId !== previewFixtures\.status\.report\?\.id/u);
    assert.match(preview, /args\.sourceId[\s\S]*args\.instanceId[\s\S]*args\.outcomes[\s\S]*args\.status/u);
    assert.match(preview, /aliasBatchSelectable\(finding\)/u);
    assert.match(preview, /eligibleCount: eligibleKeys\.length/u);
    assert.match(preview, /eligibleKeys: eligibleKeys\.slice\(0, 25\)/u);
});
