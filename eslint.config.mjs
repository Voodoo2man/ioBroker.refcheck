// ioBroker eslint template configuration file for js and ts files
// Please note that esm or react based modules need additional modules loaded.
import config from '@iobroker/eslint-config';

export default [
    ...config,
    {
        // specify files to exclude from linting here
        ignores: [
            '.dev-server/',
            '.vscode/',
            '*.test.js',
            'test/**/*.js',
            '*.config.mjs',
            'build/',
            '.test-build/',
            'admin/dashboard.js',
            'admin/words.js',
            'admin/admin.d.ts',
            'admin/blockly.js',
            '**/adapter-config.d.ts',
            'widgets/**/*.js',
        ],
    },
    {
        rules: { 'jsdoc/require-jsdoc': 'off' },
    },
    {
        files: ['src-admin/**/*.ts'],
        languageOptions: {
            parserOptions: {
                projectService: false,
                project: ['./tsconfig.admin.json'],
                tsconfigRootDir: import.meta.dirname,
            },
        },
    },
    {
        files: ['test/**/*.ts'],
        rules: { '@typescript-eslint/require-await': 'off' },
    },
];
