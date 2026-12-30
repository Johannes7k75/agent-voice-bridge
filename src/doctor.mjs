import {generateDependencyReport} from '@discordjs/voice';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
console.log(generateDependencyReport());
if(process.platform==='win32'){
 const py=process.env.PYTHON||'.venv\\Scripts\\python.exe';
 const r=spawnSync(py,[fileURLToPath(new URL('../scripts/audio_windows.py',import.meta.url)),'list'],{stdio:'inherit'});if(r.error||r.status!==0)process.exitCode=1;
}else{
 for(const kind of ['sources','sinks']){console.log(`\nPulse ${kind}:`);const r=spawnSync('pactl',['list','short',kind],{stdio:'inherit'});if(r.error||r.status!==0)process.exitCode=1;}
}
