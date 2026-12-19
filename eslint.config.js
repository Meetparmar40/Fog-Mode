import parser from '@typescript-eslint/parser'

const areas = ['web', 'rail', 'planner', 'runtime']
export default [
  {
    files: ['**/*.{ts,tsx,mjs,js}'],
    languageOptions: { parser },
    rules: {
      'no-debugger': 'error',
      'no-duplicate-imports': 'error',
      'no-trailing-spaces': 'error',
      'eol-last': ['error', 'always'],
      'quotes': ['error', 'single', { avoidEscape: true }],
      'semi': ['error', 'never'],
      'comma-dangle': ['error', 'always-multiline'],
    },
  },
  ...['contracts', ...areas].map(area => ({
    files: [area === 'contracts' ? 'contracts/**/*.ts' : `src/${area}/**/*.{ts,tsx}`],
    rules: {
      'no-restricted-imports': ['error', {
        patterns: areas.filter(other => other !== area &&
          !(area === 'runtime' && ['rail', 'planner'].includes(other)))
          .map(other => `**/${other}/**`),
      }],
    },
  })),
]
