// node --test .github/scripts/
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  extractLinks,
  findBrokenLinks,
  resolveLink,
  scanRepo,
} from './md-links.mjs';
import { isolateGit } from './test-env.mjs';

isolateGit();

const dests = (md) => extractLinks(md).map((l) => l.dest);

describe('extractLinks', () => {
  it('reads inline links, images and reference definitions with line numbers', () => {
    const md =
      'see [a](a.md) and ![img](img/x.png "title")\n\n[ref]: ./docs/b.md\n';
    assert.deepEqual(extractLinks(md), [
      { line: 1, dest: 'a.md' },
      { line: 1, dest: 'img/x.png' },
      { line: 3, dest: './docs/b.md' },
    ]);
  });

  it('handles angle-bracket destinations, balanced parens and nested link text', () => {
    assert.deepEqual(dests('[x](<my file.md>) [y](a(1).md) [a [b] c](n.md)'), [
      'my file.md',
      'a(1).md',
      'n.md',
    ]);
  });

  it('skips fenced code (backtick and tilde, CRLF) until a matching close', () => {
    const md = [
      '```md',
      '[no](fenced.md)',
      '~~~',
      '[still](fenced.md)',
      '```',
      '~~~~',
      '[no](tilde.md)',
      '~~~~',
      '[yes](after.md)',
    ].join('\r\n');
    assert.deepEqual(dests(md), ['after.md']);
  });

  it('does not treat a backtick line with a backtick in its info as a fence', () => {
    assert.deepEqual(dests('``` a`b\n[yes](x.md)'), ['x.md']);
  });

  it('skips inline code spans, HTML comments and escaped brackets', () => {
    const md =
      'use `[no](code.md)` or ``[no](`x`.md)``\n<!-- [no](c.md)\n[no](d.md) -->\n\\[no\\](e.md) [yes](f.md)';
    assert.deepEqual(dests(md), ['f.md']);
  });

  it('only takes a whole-line reference definition outside a paragraph', () => {
    const md = [
      '[^1]: footnote (see foo)',
      '[참고]: 이 문서는 예시입니다.',
      '[b]: missing.md [c](inline.md)',
      'Some text',
      '[note]: not-a-def.md',
      '',
      '[ok]: def.md "title"',
      '[ok2]: <two words.md>',
    ].join('\n');
    assert.deepEqual(dests(md), ['inline.md', 'def.md', 'two words.md']);
  });

  it('skips fences nested in lists and blockquotes', () => {
    const md = [
      '- a',
      '  - b',
      '',
      '    ```',
      '    [x](list.md)',
      '    ```',
      '> ```md',
      '> [x](quote.md)',
      '> ```',
      '> [yes](quoted.md)',
    ].join('\n');
    assert.deepEqual(dests(md), ['quoted.md']);
  });

  it('does not let a comment opener inside code hide later links', () => {
    const md =
      'marker `<!--` here\n\n[a](a.md)\n```html\n<!-- open\n```\n[b](b.md)';
    assert.deepEqual(dests(md), ['a.md', 'b.md']);
  });

  it('takes a definition after a comment-only line or a setext heading, not after a trailing comment', () => {
    const md = [
      '<!-- links -->',
      '[a]: a.md',
      '<!--',
      'note',
      '-->',
      '[b]: b.md',
      'Title',
      '=====',
      '[c]: c.md',
      '',
      '[d]: d.md <!-- note -->',
    ].join('\n');
    assert.deepEqual(dests(md), ['a.md', 'b.md', 'c.md']);
  });

  it('does not close a fence on a deeper-indented or quoted fence line', () => {
    const nested =
      '```md\n- item\n\n    ```bash\n    x\n    ```\n```\n[after](after.md)';
    assert.deepEqual(dests(nested), ['after.md']);
    const quoted = '```md\n> ```\n> [q](no.md)\n> ```\n```\n[after](after.md)';
    assert.deepEqual(dests(quoted), ['after.md']);
  });

  it('ends a quoted fence when the blockquote ends', () => {
    assert.deepEqual(dests('> ```\n> [no](code.md)\n\n[a](a.md)'), ['a.md']);
  });

  it('ignores the mark when it only appears inside a code span', () => {
    assert.deepEqual(
      dests('Add `<!-- md-links: ignore -->` to skip. [g](g.md)'),
      ['g.md'],
    );
  });

  it('skips lines carrying the ignore mark', () => {
    const md = '[ci](../../actions) <!-- md-links: ignore -->\n[yes](y.md)';
    assert.deepEqual(dests(md), ['y.md']);
  });

  it('reads destinations with leading whitespace', () => {
    assert.deepEqual(dests('[x]( README.md )'), ['README.md']);
  });
});

describe('resolveLink', () => {
  it('resolves relative to the linking file and strips anchors and queries', () => {
    assert.equal(
      resolveLink('.claude/rules/a.md', '../settings.json#x'),
      '.claude/settings.json',
    );
    assert.equal(resolveLink('docs/a.md', 'b.md?plain=1'), 'docs/b.md');
    assert.equal(resolveLink('docs/a.md', 'my%20file.md'), 'docs/my file.md');
  });

  it('resolves a leading slash against the repository root', () => {
    assert.equal(resolveLink('docs/a.md', '/README.md'), 'README.md');
  });

  it('unescapes backslashes and character references, keeps a backslash path literal', () => {
    assert.equal(resolveLink('a.md', 'a\\(1\\).md'), 'a(1).md');
    assert.equal(resolveLink('a.md', 'README&#46;md'), 'README.md');
    assert.equal(resolveLink('a.md', 'docs\\guide.md'), 'docs\\guide.md');
  });

  it('ignores external links and pure anchors', () => {
    for (const dest of [
      'https://x.dev/a.md',
      'mailto:a@b.c',
      '#section',
      '//cdn.dev/x',
    ])
      assert.equal(resolveLink('a.md', dest), null);
  });
});

describe('findBrokenLinks', () => {
  const tracked = [
    'README.md',
    'docs/guide.md',
    '.claude/rules/a.md',
    '.claude/settings.json',
  ];

  it('accepts tracked files and their directories', () => {
    const files = [
      {
        path: 'README.md',
        content: '[g](docs/guide.md) [d](docs/) [r](.claude/rules)',
      },
      {
        path: '.claude/rules/a.md',
        content: '[s](../settings.json) [up](../../README.md)',
      },
    ];
    assert.deepEqual(findBrokenLinks(files, tracked), []);
  });

  it('reports missing, case-mismatched and out-of-repo targets', () => {
    const files = [
      {
        path: 'docs/guide.md',
        content:
          '[gone](missing.md)\n[case](../readme.md)\n[out](../../other/README.md)',
      },
    ];
    assert.deepEqual(findBrokenLinks(files, tracked), [
      { file: 'docs/guide.md', line: 1, dest: 'missing.md' },
      { file: 'docs/guide.md', line: 2, dest: '../readme.md' },
      { file: 'docs/guide.md', line: 3, dest: '../../other/README.md' },
    ]);
  });
});

describe('scanRepo', () => {
  it('reports a link to a tracked file deleted from the working tree instead of crashing', () => {
    const dir = mkdtempSync(join(tmpdir(), 'md-links-'));
    try {
      const git = (...args) =>
        execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe' });
      git('init', '-q');
      mkdirSync(join(dir, 'docs'));
      writeFileSync(
        join(dir, 'README.md'),
        '[guide](docs/gone.md) [sub](docs/)\n',
      );
      writeFileSync(join(dir, 'docs/gone.md'), '[back](../README.md)\n');
      git('add', '.');
      rmSync(join(dir, 'docs/gone.md'));
      assert.deepEqual(scanRepo(join(dir, 'docs')), [
        { file: 'README.md', line: 1, dest: 'docs/gone.md' },
        { file: 'README.md', line: 1, dest: 'docs/' },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('repository', () => {
  it('has no broken relative links in tracked Markdown', () => {
    const broken = scanRepo(dirname(fileURLToPath(import.meta.url)));
    assert.deepEqual(
      broken.map((b) => `${b.file}:${b.line} → ${b.dest}`),
      [],
    );
  });
});
