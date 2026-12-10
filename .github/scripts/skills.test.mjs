// node --test .github/scripts/
import assert from 'node:assert/strict';
import { dirname } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  checkSkill,
  parseFrontmatter,
  scanRepo,
  SKILL_PATH_RE,
} from './skills.mjs';
import { isolateGit } from './test-env.mjs';

isolateGit();

const PATH = '.claude/skills/my-skill/SKILL.md';
const skill = (fm) => `---\n${fm}\n---\n\n# Body\n`;

describe('parseFrontmatter', () => {
  it('reads single-line, quoted and folded / literal block values', () => {
    const text = skill(
      [
        'name: "my-skill"',
        'description: >',
        '  Use for X.',
        '',
        '  And Y.',
        'notes: |-',
        '  a',
        '  b',
        'allowed-tools: Read',
      ].join('\n'),
    );
    assert.deepEqual(parseFrontmatter(text), {
      name: 'my-skill',
      description: 'Use for X.\nAnd Y.',
      notes: 'a\nb',
      'allowed-tools': 'Read',
    });
  });

  it('requires the frontmatter to start the file (BOM and CRLF allowed)', () => {
    assert.equal(parseFrontmatter('# Title\n---\nname: x\n---\n'), null);
    assert.deepEqual(parseFrontmatter('\uFEFF---\r\nname: x\r\n---\r\n'), {
      name: 'x',
    });
  });
  it('strips comments and quotes and joins plain multi-line values', () => {
    const text = skill(
      [
        "name: 'my-skill' # comment",
        'description:',
        '  Use for X',
        '  and Y. # comment',
        'tag: plain # comment',
        'quoted: "a \\"b\\""',
        "single: 'it''s'",
        'empty: ~',
        'folded: >-2 # header comment',
        '    kept',
      ].join('\n'),
    );
    assert.deepEqual(parseFrontmatter(text), {
      name: 'my-skill',
      description: 'Use for X and Y.',
      tag: 'plain',
      quoted: 'a "b"',
      single: "it's",
      empty: undefined,
      folded: 'kept',
    });
  });

  it('reads quoted keys and decodes double-quoted escapes', () => {
    const esc = `${String.fromCharCode(92)}u00e9`;
    const fm = parseFrontmatter(
      skill(`"name": my-skill\n'description': "${esc.repeat(1024)}"`),
    );
    assert.equal(fm.name, 'my-skill');
    assert.equal(fm.description, 'é'.repeat(1024));
  });

  it('stays fast on a long run of spaces', () => {
    const start = performance.now();
    parseFrontmatter(skill(`description: a${' '.repeat(300_000)}b`));
    assert.ok(performance.now() - start < 1000);
  });

  it('accepts trailing spaces on the fences and an empty frontmatter', () => {
    assert.deepEqual(parseFrontmatter('---  \nname: x\n---  \n'), {
      name: 'x',
    });
    assert.deepEqual(parseFrontmatter('---\n---\n'), {});
  });
});

describe('checkSkill', () => {
  it('accepts a valid skill', () => {
    assert.deepEqual(
      checkSkill(PATH, skill('name: my-skill\ndescription: Use for X.')),
      [],
    );
  });

  it('reports a name that differs from the folder or breaks the format', () => {
    assert.deepEqual(checkSkill(PATH, skill('name: other\ndescription: d')), [
      'name "other" must equal the folder name "my-skill"',
    ]);
    const bad = 'My_Skill';
    assert.deepEqual(
      checkSkill(
        `.claude/skills/${bad}/SKILL.md`,
        skill(`name: ${bad}\ndescription: d`),
      ),
      [`name "${bad}" must be lowercase letters, digits and single hyphens`],
    );
    const long = 'a'.repeat(65);
    assert.deepEqual(
      checkSkill(
        `.claude/skills/${long}/SKILL.md`,
        skill(`name: ${long}\ndescription: d`),
      ),
      ['name is 65 characters (max 64)'],
    );
  });

  it('reports null, blank and empty-frontmatter fields as missing', () => {
    assert.deepEqual(
      checkSkill(PATH, skill("name: my-skill\ndescription: ' '")),
      ['missing description'],
    );
    assert.deepEqual(
      checkSkill(PATH, skill('name: my-skill\ndescription: null')),
      ['missing description'],
    );
    assert.deepEqual(checkSkill(PATH, '---\n---\n'), [
      'missing name',
      'missing description',
    ]);
  });

  it('counts characters, not UTF-16 code units', () => {
    assert.deepEqual(
      checkSkill(
        PATH,
        skill(`name: my-skill\ndescription: ${'😀'.repeat(1024)}`),
      ),
      [],
    );
  });

  it('reports a missing or oversized description and missing frontmatter', () => {
    assert.deepEqual(checkSkill(PATH, skill('name: my-skill')), [
      'missing description',
    ]);
    assert.deepEqual(
      checkSkill(
        PATH,
        skill(`name: my-skill\ndescription: ${'x'.repeat(1025)}`),
      ),
      ['description is 1025 characters (max 1024)'],
    );
    assert.deepEqual(checkSkill(PATH, '# no frontmatter'), [
      'frontmatter (`---` … `---`) must start the file',
    ]);
  });
});

describe('SKILL_PATH_RE', () => {
  it('matches skills in agent folders, including nested projects', () => {
    for (const p of [
      PATH,
      'apps/web/.claude/skills/x/SKILL.md',
      '.cursor/skills/x/SKILL.md',
      '.agents/skills/x/SKILL.md',
    ])
      assert.ok(SKILL_PATH_RE.test(p), p);
    for (const p of [
      '.claude/skills/x/references/SKILL.md',
      'skills/x/SKILL.md',
      '.claude/skills/SKILL.md',
    ])
      assert.ok(!SKILL_PATH_RE.test(p), p);
  });
});

describe('repository', () => {
  it('has valid skill frontmatter', () => {
    const problems = scanRepo(dirname(fileURLToPath(import.meta.url)));
    assert.deepEqual(
      problems.map((p) => `${p.file}: ${p.problem}`),
      [],
    );
  });
});
