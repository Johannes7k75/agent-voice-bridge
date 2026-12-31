// Lists servers with voice channels or finds members, for the settings window. Changes nothing.
// The request comes as JSON on standard input, so that the token never shows up in a process list.
import { createDiscordCall } from '../direct-messages/discord-api.ts';
import {
  findMembers,
  findUsers,
  listServers,
  parseDirectoryRequest,
} from '../discord/directory.ts';
import { errorMessage } from '../shared/errors.ts';

try {
  const request = parseDirectoryRequest(await Bun.stdin.text());
  const call = createDiscordCall(request.token);
  const answer = () => {
    if (request.request === 'servers') {
      return listServers(call);
    }
    if (request.request === 'users') {
      return findUsers(call, request.ids);
    }
    return findMembers(call, request.serverId, request.query);
  };
  console.log(JSON.stringify(await answer()));
} catch (error) {
  console.error(errorMessage(error));
  process.exitCode = 1;
}
