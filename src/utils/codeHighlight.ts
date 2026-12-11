/**
 * Lightweight, zero-dependency syntax tokenizer for Telegram-style code blocks.
 * Supports JS/TS, Python, Rust, Go, C/C++/Java, Shell/Bash, JSON, HTML/XML, CSS, SQL, YAML.
 */

export type CodeTokenKind =
  | 'plain'
  | 'comment'
  | 'string'
  | 'keyword'
  | 'number'
  | 'literal'
  | 'type'
  | 'function'
  | 'property'
  | 'tag'
  | 'operator';

export interface CodeToken {
  kind: CodeTokenKind;
  text: string;
}

const COMMON_KEYWORDS = new Set([
  // JS / TS
  'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue', 'debugger',
  'default', 'delete', 'do', 'else', 'enum', 'export', 'extends', 'finally', 'for',
  'from', 'function', 'get', 'if', 'implements', 'import', 'in', 'instanceof', 'interface',
  'let', 'new', 'of', 'private', 'protected', 'public', 'readonly', 'return', 'set',
  'static', 'super', 'switch', 'this', 'throw', 'try', 'type', 'typeof', 'var', 'void',
  'while', 'with', 'yield', 'as', 'is', 'keyof', 'infer', 'satisfies', 'declare', 'namespace',
  // Python
  'and', 'assert', 'def', 'del', 'elif', 'except', 'global', 'lambda', 'nonlocal', 'not',
  'or', 'pass', 'raise', 'match', 'self',
  // Rust / Go / C / Java / Swift
  'fn', 'mut', 'pub', 'impl', 'struct', 'trait', 'use', 'mod', 'crate', 'where', 'loop',
  'move', 'ref', 'unsafe', 'extern', 'dyn', 'func', 'package', 'chan', 'defer', 'go',
  'select', 'range', 'map', 'int', 'float', 'double', 'char', 'bool', 'long', 'short',
  'unsigned', 'signed', 'auto', 'sizeof', 'typedef', 'virtual', 'override', 'final',
  'abstract', 'throws', 'synchronized', 'volatile', 'guard', 'protocol', 'extension',
  // Shell
  'fi', 'then', 'esac', 'done', 'local', 'echo', 'export', 'exit', 'source',
  // SQL
  'SELECT', 'FROM', 'WHERE', 'INSERT', 'INTO', 'VALUES', 'UPDATE', 'SET', 'DELETE',
  'CREATE', 'TABLE', 'DROP', 'ALTER', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'ON',
  'GROUP', 'BY', 'ORDER', 'LIMIT', 'OFFSET', 'HAVING', 'AS', 'AND', 'OR', 'NOT', 'IN',
  'EXISTS', 'DISTINCT', 'UNION', 'ALL', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'NULL',
  'select', 'where', 'insert', 'into', 'values', 'update', 'create', 'table', 'drop',
  'alter', 'join', 'left', 'right', 'inner', 'outer', 'group', 'order', 'limit', 'having',
]);

const LITERALS = new Set([
  'true', 'false', 'null', 'undefined', 'NaN', 'Infinity',
  'True', 'False', 'None', 'nil', 'NULL', 'TRUE', 'FALSE',
]);

function normalizeLang(lang?: string): string {
  const raw = (lang ?? '').trim().toLowerCase();
  if (['js', 'jsx', 'mjs', 'cjs', 'javascript'].includes(raw)) return 'js';
  if (['ts', 'tsx', 'mts', 'cts', 'typescript'].includes(raw)) return 'ts';
  if (['py', 'python', 'python3'].includes(raw)) return 'py';
  if (['sh', 'bash', 'zsh', 'shell', 'fish'].includes(raw)) return 'sh';
  if (['json', 'jsonc', 'json5'].includes(raw)) return 'json';
  if (['html', 'xml', 'svg', 'xhtml'].includes(raw)) return 'html';
  if (['css', 'scss', 'less'].includes(raw)) return 'css';
  if (['sql', 'postgres', 'postgresql', 'sqlite', 'mysql'].includes(raw)) return 'sql';
  if (['yml', 'yaml', 'toml', 'ini', 'conf'].includes(raw)) return 'yaml';
  if (['rs', 'rust'].includes(raw)) return 'rust';
  if (['go', 'golang'].includes(raw)) return 'go';
  return raw;
}

function pushToken(tokens: CodeToken[], kind: CodeTokenKind, text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.kind === kind) {
    last.text += text;
  } else {
    tokens.push({ kind, text });
  }
}

export function tokenizeCode(code: string, language?: string): CodeToken[] {
  if (!code) return [];
  // Safety cap for huge pastes so rendering stays instant
  if (code.length > 24_000) {
    return [{ kind: 'plain', text: code }];
  }

  const lang = normalizeLang(language);
  const hashComment = lang === 'py' || lang === 'sh' || lang === 'yaml' || lang === '';
  const dashComment = lang === 'sql';
  const slashComment = !dashComment && lang !== 'py' && lang !== 'yaml';
  const isHtml = lang === 'html';
  const isJson = lang === 'json';

  const tokens: CodeToken[] = [];
  let i = 0;
  const len = code.length;

  while (i < len) {
    const ch = code[i];
    const next = code[i + 1];

    // HTML / XML comments <!-- ... -->
    if (isHtml && ch === '<' && code.startsWith('<!--', i)) {
      const end = code.indexOf('-->', i + 4);
      const stop = end >= 0 ? end + 3 : len;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Line comment // ...
    if (slashComment && ch === '/' && next === '/') {
      const nl = code.indexOf('\n', i + 2);
      const stop = nl >= 0 ? nl : len;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comment /* ... */
    if (slashComment && ch === '/' && next === '*') {
      const end = code.indexOf('*/', i + 2);
      const stop = end >= 0 ? end + 2 : len;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Hash comment # ... (not CSS hex color like #fff)
    if (hashComment && ch === '#' && (i === 0 || /[\s,;(\[{]/.test(code[i - 1]))) {
      const nl = code.indexOf('\n', i + 1);
      const stop = nl >= 0 ? nl : len;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // SQL -- comment
    if (dashComment && ch === '-' && next === '-') {
      const nl = code.indexOf('\n', i + 2);
      const stop = nl >= 0 ? nl : len;
      pushToken(tokens, 'comment', code.slice(i, stop));
      i = stop;
      continue;
    }

    // Strings: "...", '...', `...`
    if (ch === '"' || ch === "'" || ch === '`') {
      const quote = ch;
      let j = i + 1;
      while (j < len) {
        if (code[j] === '\\' && j + 1 < len) {
          j += 2;
          continue;
        }
        if (code[j] === quote) {
          j += 1;
          break;
        }
        if (quote !== '`' && code[j] === '\n') {
          break;
        }
        j += 1;
      }
      const strText = code.slice(i, j);
      // Detect JSON / object property keys: "key":
      let k = j;
      while (k < len && (code[k] === ' ' || code[k] === '\t')) k += 1;
      if ((isJson || quote === '"') && code[k] === ':') {
        pushToken(tokens, 'property', strText);
      } else {
        pushToken(tokens, 'string', strText);
      }
      i = j;
      continue;
    }

    // HTML / JSX tags: <tagName or </tagName
    if (ch === '<' && (next === '/' || (next && /[a-zA-Z]/.test(next)))) {
      const m = /^<\/?[a-zA-Z][a-zA-Z0-9._:-]*/.exec(code.slice(i));
      if (m) {
        pushToken(tokens, 'tag', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Numbers (hex, binary, float, int)
    if (/[0-9]/.test(ch) && (i === 0 || !/[a-zA-Z0-9_$]/.test(code[i - 1]))) {
      const m = /^(?:0[xX][0-9a-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:n|u8|u16|u32|u64|i32|i64|f32|f64|px|rem|em|%|ms|s)?/.exec(
        code.slice(i)
      );
      if (m) {
        pushToken(tokens, 'number', m[0]);
        i += m[0].length;
        continue;
      }
    }

    // Identifiers, keywords, types, functions, YAML/CSS properties
    if (/[a-zA-Z_$@]/.test(ch)) {
      const m = /^[@$a-zA-Z_][a-zA-Z0-9_-]*/.exec(code.slice(i));
      if (m) {
        const word = m[0];
        const after = i + word.length;
        let k = after;
        while (k < len && (code[k] === ' ' || code[k] === '\t')) k += 1;

        if (word.startsWith('@')) {
          pushToken(tokens, 'keyword', word);
        } else if (LITERALS.has(word)) {
          pushToken(tokens, 'literal', word);
        } else if (!isJson && COMMON_KEYWORDS.has(word)) {
          pushToken(tokens, 'keyword', word);
        } else if ((lang === 'yaml' || lang === 'css') && code[k] === ':') {
          pushToken(tokens, 'property', word);
        } else if (code[k] === '(') {
          pushToken(tokens, 'function', word);
        } else if (/^[A-Z][a-zA-Z0-9_]*$/.test(word) && word.length > 1) {
          pushToken(tokens, 'type', word);
        } else {
          pushToken(tokens, 'plain', word);
        }
        i = after;
        continue;
      }
    }

    // Punctuation / operators
    if (/[=+\-*/<>!&|?:;{}()[\],.]/.test(ch)) {
      pushToken(tokens, 'operator', ch);
      i += 1;
      continue;
    }

    pushToken(tokens, 'plain', ch);
    i += 1;
  }

  return tokens;
}
