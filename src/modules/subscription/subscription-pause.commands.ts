import { Injectable } from '@nestjs/common';
import { ChannelType, MessageFlags, PermissionFlagsBits } from 'discord.js';
import { Context, Options, SlashCommand } from 'necord';
import type { SlashCommandContext } from 'necord';
import {
  gameSourceNames,
  type GamePlatformType,
} from '../../gamesources/index.js';
import { PlatformOptionDto } from './dto/platform-option.dto.js';
import {
  SubscriptionNotFoundError,
  SubscriptionService,
} from './subscription.service.js';

@Injectable()
export class SubscriptionPauseCommands {
  constructor(private readonly subscriptions: SubscriptionService) {}

  @SlashCommand({
    name: 'pause',
    description: 'Pause platform announcements in this channel',
    defaultMemberPermissions: PermissionFlagsBits.Administrator,
    dmPermission: false,
  })
  async pause(
    @Context() context: SlashCommandContext,
    @Options() { platform }: PlatformOptionDto,
  ) {
    return this.update(context, platform, true);
  }

  @SlashCommand({
    name: 'resume',
    description: 'Resume announcements without replaying missed offers',
    defaultMemberPermissions: PermissionFlagsBits.Administrator,
    dmPermission: false,
  })
  async resume(
    @Context() context: SlashCommandContext,
    @Options() { platform }: PlatformOptionDto,
  ) {
    return this.update(context, platform, false);
  }

  private async update(
    [interaction]: SlashCommandContext,
    platform: GamePlatformType,
    paused: boolean,
  ) {
    const { guild, channel } = interaction;
    const reply = (content: string) =>
      interaction.reply({ content, flags: MessageFlags.Ephemeral });
    if (!guild || channel?.type !== ChannelType.GuildText) {
      return reply('Use this command in a server text channel.');
    }
    const name = gameSourceNames[platform];
    try {
      await this.subscriptions.setPaused(
        platform,
        channel.id,
        guild.id,
        paused,
      );
    } catch (error) {
      if (error instanceof SubscriptionNotFoundError) {
        return reply(`This channel has no subscription to ${name}.`);
      }
      throw error;
    }
    return reply(
      `${name} announcements ${paused ? 'paused' : 'resumed'} in this channel.`,
    );
  }
}
