import { expect, it, vi } from 'vitest';

// Run each extractor against the checkout, substituting only the SDK boundary.
const result = vi.fn();
vi.mock('@githubnext/projections-sdk/extractor', async () => {
  const { existsSync, globSync } = await import('node:fs');
  return {
    request: {
      root: process.cwd(),
      files: () =>
        globSync('src/**/*.ts').map((file) => file.replaceAll('\\', '/')),
      subjectExists: existsSync,
    },
    result,
  };
});

async function extract(name: string) {
  result.mockClear();
  vi.resetModules();
  await import(`./${name}/extract.mjs`);
  expect(result).toHaveBeenCalledOnce();
  return result.mock.calls[0][0];
}

it('gates only the announcement pass and connects delivery to Discord', async () => {
  const { entities, relationships } = await extract('broadcast-pipeline');
  expect(entities['pass:PlatformScheduler.syncAll'].data).not.toHaveProperty(
    'killSwitch',
  );
  expect(entities['pass:PlatformScheduler.broadcastAll'].data.killSwitch).toBe(
    'BROADCAST_ENABLED',
  );
  expect(relationships).toContainEqual(
    expect.objectContaining({
      from: 'step:GenericPlatform.deliverGames',
      to: 'step:BroadcastService.send',
    }),
  );
});

it('keeps commas in quoted command descriptions', async () => {
  const { entities } = await extract('discord-commands');
  expect(entities['command:subscribe'].data.description).toBe(
    'Subscribe for gaming offer news from platforms like Gamepass, Epic, etc.',
  );
});

it('includes type imports mixed with values', async () => {
  const { entities } = await extract('platform-registry');
  expect(
    entities['consumer:src/modules/subscription/dto/platform-option.dto.ts']
      .data.derives,
  ).toContain('GamePlatformType');
});

it('uses database nullability and implicit join column names', async () => {
  vi.doMock('node:fs', async (original) => {
    const fs = await original<typeof import('node:fs')>();
    return {
      ...fs,
      readFileSync: (file: string) =>
        fs
          .readFileSync(file, 'utf8')
          .replace("type: 'bigint', nullable: true", "type: 'bigint'")
          .replace("@JoinColumn({ name: 'guild_id' })", ''),
    };
  });
  try {
    const { entities, relationships } = await extract('database-schema');
    expect(entities['column:catalog_epic.price'].data.nullable).toBe(false);
    expect(entities['column:catalog_epic.size'].data.nullable).toBe(true);
    expect(relationships).toContainEqual(
      expect.objectContaining({
        kind: 'foreign-key',
        data: expect.objectContaining({ columns: ['guildId'] }),
      }),
    );
  } finally {
    vi.doUnmock('node:fs');
  }
});
