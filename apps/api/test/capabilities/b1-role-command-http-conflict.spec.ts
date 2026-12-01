import { ConflictException, ForbiddenException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { B1RoleCommandHttpService } from '../../src/capabilities/b1-role-command-http.service';
import { B1RoleCommandWriter, type B1RoleCommandInput } from '../../src/capabilities/b1-role-command-writer';
import type { PrismaService } from '../../src/prisma/prisma.service';

describe('B1 HTTP transaction conflict boundary', () => {
  const command: B1RoleCommandInput = {
    operation: 'APPOINT', role: 'PRINCIPAL',
    targetUserId: '22222222-2222-4222-8222-222222222222',
    expectedSeatVersion: '1', expectedAuthorizationEpoch: '0',
    requestKey: 'b1-conflict-test',
  };
  const actor = '11111111-1111-4111-8111-111111111111';
  const service = new B1RoleCommandHttpService({} as PrismaService);

  beforeEach(() => {
    jest.spyOn(B1RoleCommandHttpService, 'activationBlockers').mockReturnValue([]);
  });
  afterEach(() => jest.restoreAllMocks());

  it.each([
    ['P2034', undefined],
    ['P2010', { code: '40001' }],
    ['P2010', { code: '40P01' }],
  ])('maps a confirmed aborted transaction %s to HTTP 409 without replay', async (code, meta) => {
    const writer = jest.spyOn(B1RoleCommandWriter.prototype, 'execute').mockRejectedValue(
      new Prisma.PrismaClientKnownRequestError('synthetic transaction failure', {
        code: code as string, clientVersion: '5', meta: meta as Record<string, unknown> | undefined,
      }),
    );
    await expect(service.execute(command, actor)).rejects.toMatchObject({
      message: 'B1_CONCURRENT_COMMAND_CONFLICT', status: 409,
    });
    expect(writer).toHaveBeenCalledTimes(1);
  });

  it('preserves application conflicts and unexpected database errors', async () => {
    const conflict = new ConflictException('STALE_AUTHORIZATION_EPOCH');
    const unexpected = new Prisma.PrismaClientKnownRequestError('synthetic constraint failure', {
      code: 'P2010', clientVersion: '5', meta: { code: '23514' },
    });
    const writer = jest.spyOn(B1RoleCommandWriter.prototype, 'execute')
      .mockRejectedValueOnce(conflict).mockRejectedValueOnce(unexpected);
    await expect(service.execute(command, actor)).rejects.toBe(conflict);
    await expect(service.execute(command, actor)).rejects.toBe(unexpected);
    expect(writer).toHaveBeenCalledTimes(2);
  });

  it('does not reach the writer with a closed activation gate', async () => {
    jest.spyOn(B1RoleCommandHttpService, 'activationBlockers').mockReturnValue(['B1_ROLE_COMMANDS_ENABLED']);
    const writer = jest.spyOn(B1RoleCommandWriter.prototype, 'execute');
    await expect(service.execute(command, actor)).rejects.toBeInstanceOf(ForbiddenException);
    expect(writer).not.toHaveBeenCalled();
  });
});
