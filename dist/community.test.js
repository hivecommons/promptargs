import { test } from 'node:test';
import assert from 'node:assert';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
// The Hive Commons community links (hivecommons/promptargs#414, #450) must
// stay reachable from both places newcomers land: the README npm renders and
// the GitHub "New issue" chooser.
const LINKS = [
    'https://hivecommons.dev/discord',
    'https://www.twitch.tv/hivecommons',
    'https://docs.hivecommons.dev/docs/community/meetings',
];
test('README Contributing & Community section links Discord, Twitch and the community meeting', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf-8');
    const start = readme.indexOf('## Contributing & Community');
    assert.notStrictEqual(start, -1, 'README lost its "Contributing & Community" section');
    const end = readme.indexOf('\n## ', start + 1);
    const section = readme.slice(start, end === -1 ? undefined : end);
    for (const url of LINKS)
        assert.ok(section.includes(`(${url})`), `README community section is missing ${url}`);
});
test('issue chooser config lists Discord, Twitch and community meeting contact links', () => {
    const config = readFileSync(join(ROOT, '.github', 'ISSUE_TEMPLATE', 'config.yml'), 'utf-8');
    for (const url of LINKS)
        assert.match(config, new RegExp(`^\\s+url: ${url.replace(/[.]/g, '\\.')}$`, 'm'), `config.yml is missing ${url}`);
});
test('CONTRIBUTING.md points newcomers at starter issues, the integration form, Discord and the community meeting (hivecommons/promptargs#469)', () => {
    const contributing = readFileSync(join(ROOT, 'CONTRIBUTING.md'), 'utf-8');
    const start = contributing.indexOf('## Finding something to work on');
    assert.notStrictEqual(start, -1, 'CONTRIBUTING.md lost its "Finding something to work on" section');
    const end = contributing.indexOf('\n## ', start + 1);
    const section = contributing.slice(start, end === -1 ? undefined : end);
    const expected = [
        'https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22good+first+issue%22',
        'https://github.com/hivecommons/promptargs/issues?q=is%3Aissue+is%3Aopen+label%3A%22help+wanted%22',
        'https://github.com/hivecommons/promptargs/issues/new?template=integration_request.yml',
        LINKS[0],
        LINKS[2],
    ];
    for (const url of expected)
        assert.ok(section.includes(`(${url})`), `CONTRIBUTING.md is missing ${url}`);
});
test('integration form offers every AI tool the README documents a skill for', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf-8');
    const form = readFileSync(join(ROOT, '.github', 'ISSUE_TEMPLATE', 'integration_request.yml'), 'utf-8');
    const start = readme.indexOf('### As a skill inside your AI tool');
    assert.notStrictEqual(start, -1, 'README lost its "As a skill inside your AI tool" section');
    const section = readme.slice(start, readme.indexOf('\n---', start));
    const tools = [...section.matchAll(/^\*\*([^*:]+):\*\*/gm)].flatMap((m) => m[1].split(' / '));
    assert.ok(tools.length > 0, 'README skill section names no tools');
    for (const tool of tools) {
        assert.match(form, new RegExp(`^ {8}- (\\w+ )?${tool}$`, 'm'), `integration_request.yml is missing ${tool}`);
    }
});
//# sourceMappingURL=community.test.js.map