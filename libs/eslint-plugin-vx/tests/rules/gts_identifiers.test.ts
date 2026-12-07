import { RuleTester } from '@typescript-eslint/rule-tester';
import { join } from 'node:path';
import rule from '../../src/rules/gts_identifiers.ts';

const ruleTester = new RuleTester({
  languageOptions: {
    parserOptions: {
      ecmaVersion: 2018,
      tsconfigRootDir: join(import.meta.dirname, '../fixtures'),
      project: './tsconfig.json',
    },
  },
});

ruleTester.run('gts-identifiers', rule, {
  valid: [
    `let abc`,
    `'$abc'`,
    {
      code: `let $0, setXOffset`,
      options: [{ allowedNames: ['$0', '/setX.*/'] }],
    },
    `const abc = 12`,
    `const a_b_c = 12`,
    `function ab_() {}`,
    `function loadHttpUrl() {}`,
    `new XMLHttpRequest()`,
    `function BallotSheetImage() {}`,
    `const ONE = 1`,
    `import { TSESTree } from '@typescript-eslint/utils'`,
    `interface A { imageUrl: string }`,
    `interface A { [keyNAME: string]: string }`,
    `interface A { [propNAME]: string }`,
  ],
  invalid: [
    {
      code: 'let $abc',
      errors: [{ messageId: 'noDollarSign', line: 1 }],
    },
    {
      code: 'let $0a, a$setX',
      options: [{ allowedNames: ['$0', '/setX.*/', 'baseURL'] }],
      errors: [
        { messageId: 'noDollarSign', line: 1 },
        { messageId: 'noDollarSign', line: 1 },
      ],
    },
    {
      // Do we ever want to specifically allow jQuery?
      code: `const $button = $('.button')`,
      errors: [{ messageId: 'noDollarSign', line: 1 }],
    },
    {
      // Do we ever want to specifically allow RxJS?
      code: 'let device$',
      errors: [{ messageId: 'noDollarSign', line: 1 }],
    },
    {
      code: 'const illegalnÀme = 12',
      errors: [{ messageId: 'identifiersAllowedCharacters', line: 1 }],
    },
    {
      code: `function loadHTTPURL() {}`,
      errors: [
        {
          messageId: 'noAbbreviations',
          line: 1,
          suggestions: [
            {
              messageId: 'useCamelCase',
              output: 'function loadHttpurl() {}',
            },
          ],
        },
      ],
    },
    {
      code: `let a = { imageURL: '/logo.png' }`,
      errors: [
        {
          messageId: 'noAbbreviations',
          line: 1,
          suggestions: [
            {
              messageId: 'useCamelCase',
              output: `let a = { imageUrl: '/logo.png' }`,
            },
          ],
        },
      ],
    },
    {
      code: `interface A { imageURL: string }`,
      errors: [
        {
          messageId: 'noAbbreviations',
          line: 1,
          suggestions: [
            {
              messageId: 'useCamelCase',
              output: `interface A { imageUrl: string }`,
            },
          ],
        },
      ],
    },
    {
      code: `export * as ElectionADT from './election_adt'`,
      errors: [
        {
          messageId: 'noAbbreviations',
          line: 1,
          suggestions: [
            {
              messageId: 'useCamelCase',
              output: `export * as ElectionAdt from './election_adt'`,
            },
          ],
        },
      ],
    },
  ],
});
