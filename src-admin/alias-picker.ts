import { ThemeProvider } from '@mui/material/styles';
import { DialogSelectID, dictionary, I18n, Theme } from '@iobroker/gui-components';
import type { AdminConnection } from '@iobroker/socket-client';
import { createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';

type ObjectPickerOptions = {
    connection: AdminConnection;
    currentId?: string;
    lang: ioBroker.Languages;
    title: string;
    types: ioBroker.ObjectType[];
    dialogName?: string;
    filters?: { id?: string };
    isSelectable?: (selected: string | string[], objects: Record<string, unknown>) => Promise<boolean>;
    onSelect: (id: string) => void;
};

type AliasPickerOptions = Omit<ObjectPickerOptions, 'types' | 'isSelectable'> & {
    isSelectable: NonNullable<ObjectPickerOptions['isSelectable']>;
};

I18n.extendTranslations(dictionary);

let pickerRoot: Root | undefined;

export function isObjectPickerOpen(): boolean {
    return pickerRoot !== undefined;
}

export function closeObjectPicker(): boolean {
    if (!pickerRoot) {
        return false;
    }
    const root = pickerRoot;
    pickerRoot = undefined;
    root.unmount();
    return true;
}

export function openAdminObjectPicker(options: ObjectPickerOptions): void {
    const container = document.getElementById('alias-picker-root');
    if (!container) {
        throw new Error('The Admin object picker mount point is missing');
    }

    closeObjectPicker();
    I18n.setLanguage(options.lang);

    const storedThemeType = window.localStorage.getItem('App.themeType');
    const themeType =
        storedThemeType === 'light' || storedThemeType === 'dark'
            ? storedThemeType
            : document.documentElement.dataset.theme === 'light'
              ? 'light'
              : 'dark';
    const themeName = themeType === 'light' ? 'modernLight' : 'modernDark';
    const theme = Theme(themeName);
    const root = createRoot(container);
    pickerRoot = root;

    const close = (): void => {
        if (pickerRoot === root) {
            pickerRoot = undefined;
            root.unmount();
        }
    };

    root.render(
        createElement(
            ThemeProvider,
            { theme },
            createElement(DialogSelectID, {
                imagePrefix: '../..',
                dialogName: options.dialogName ?? 'refcheck-object-picker',
                title: options.title,
                theme,
                themeName,
                themeType,
                socket: options.connection,
                types: options.types,
                filters: options.filters,
                multiSelect: false,
                notEditable: true,
                selected: options.currentId,
                lang: options.lang,
                onSelectConfirm: options.isSelectable,
                onOk: selected => {
                    if (typeof selected === 'string' && selected) {
                        options.onSelect(selected);
                    }
                },
                onClose: close,
            }),
        ),
    );
}

export function openAliasTargetPicker(options: AliasPickerOptions): void {
    openAdminObjectPicker({ ...options, dialogName: 'refcheck-alias-target', types: ['state'] });
}
