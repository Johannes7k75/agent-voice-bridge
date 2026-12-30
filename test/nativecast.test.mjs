import {test} from 'node:test';
import assert from 'node:assert/strict';
import {nativeStreamProperties,NATIVE_PLAYBACK_APP} from '../src/devices.mjs';
test('Nativecast recognizes bridge playback as Discord without changing its PipeWire target identity',()=>{
 const p=JSON.parse(nativeStreamProperties('dot_voice_bridge_playback',{'application.name':NATIVE_PLAYBACK_APP,'node.description':NATIVE_PLAYBACK_APP}));
 assert.equal(p['node.name'],'dot_voice_bridge_playback');
 assert.match(p['application.name'],/discord/i);
 assert.equal(p['node.dont-move'],true);assert.equal(p['node.dont-reconnect'],true);
});
