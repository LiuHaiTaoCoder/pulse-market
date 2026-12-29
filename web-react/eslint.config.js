import ts from 'typescript-eslint'
import hooks from 'eslint-plugin-react-hooks'
export default ts.config(...ts.configs.recommended, {
  files: ['src/**/*.tsx', 'src/**/*.ts'],
  plugins: { 'react-hooks': hooks },
  rules: { 'react-hooks/rules-of-hooks': 'error', 'react-hooks/exhaustive-deps': 'error' },
})
