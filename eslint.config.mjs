// ESLint 9 flat config —— 代码质量统一的底座。
// 规则取向：抓「真问题」，不纠结风格（风格交给 Prettier）。
// 渐进策略：错误级只放最关键的几条，其余先警告，避免历史代码一次性爆红。
import js from '@eslint/js';
import tsParser from '@typescript-eslint/parser';
import tsPlugin from '@typescript-eslint/eslint-plugin';
import reactHooks from 'eslint-plugin-react-hooks';
import globals from 'globals';

export default [
  {
    ignores: [
      'dist/**',
      'release/**',
      'node_modules/**',
      'src-tauri/target/**',
      'src-tauri/gen/**',
      'src-tauri/vendor/**', // 第三方 vendor 打包产物，不检查
      'docs/archive/**',
      '*.apng',
    ],
  },

  // 基础推荐（JS）——仅对纯 JS 文件生效，避免 no-console/no-undef 等在 TS 里误报
  {
    files: ['**/*.{js,mjs,cjs}'],
    ...js.configs.recommended,
  },

  // TypeScript 文件（不套用 js recommended，只用下面的 TS + Hooks 规则）
  {
    files: ['**/*.{ts,tsx}'],
    languageOptions: {
      parser: tsParser,
      parserOptions: { ecmaVersion: 'latest', sourceType: 'module', ecmaFeatures: { jsx: true } },
      globals: { ...globals.browser, ...globals.node },
    },
    plugins: {
      '@typescript-eslint': tsPlugin,
      'react-hooks': reactHooks,
    },
    rules: {
      // 关闭基础 JS 里与 TS 冲突的规则
      'no-undef': 'off',
      'no-unused-vars': 'off',
      'no-empty': 'off',

      // TS 规则：
      // no-unused-vars 先设警告级——老内核有历史遗留未用变量，逐条清理性价比低（且即将随界面重写）。
      // 编辑器仍会黄色提示；新代码要求 0 警告（见 docs/开发规范.md）。等老代码迁完再升 error。
      '@typescript-eslint/no-unused-vars': [
        'warn',
        { argsIgnorePattern: '^_', varsIgnorePattern: '^_', caughtErrors: 'none' },
      ],
      '@typescript-eslint/no-duplicate-enum-values': 'error',

      // React Hooks：错误级（防止 effect/回调闭包 bug，这是播放器多状态的重灾区）
      'react-hooks/rules-of-hooks': 'error',
      'react-hooks/exhaustive-deps': 'warn',

      // 风格类：先警告，不阻塞
      eqeqeq: ['warn', 'always', { null: 'ignore' }],
      'no-var': 'warn',
    },
  },

  // 配置文件与脚本（Node 环境）：声明 Node globals，放松未使用变量
  {
    files: ['*.config.mjs', '*.config.ts', 'scripts/**/*.mjs', 'src-tauri/vendor/**/*.mjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-unused-vars': 'off', 'no-unused-vars': 'off' },
  },

  // 类型声明文件：interface 的「未使用」是误报，全部豁免
  {
    files: ['**/*.d.ts'],
    rules: { '@typescript-eslint/no-unused-vars': 'off' },
  },
];
