// Local visual workflow only. The remote runner retains its original contract.
import {DEMO_HOSTS,demoUrl,validateJob} from './contracts.js';
const rules=[
 ['elk',['www.elk-studios.com','elk-studios.com'],u=>/^\/games\/[a-z0-9-]+\/$/.test(u.pathname)],
 ['elk',['gamelauncher-stage.contentmedia.eu'],u=>u.pathname==='/1.0/game/'&&u.searchParams.getAll('mode').length===1&&u.searchParams.get('mode')==='demo'&&u.searchParams.get('operatorid')==='44'&&/^\d+$/.test(u.searchParams.get('gameid')||'')],
 ['playngo',['released.playngonetwork.com'],u=>u.pathname==='/casino/ContainerLauncher'&&u.searchParams.getAll('practice').length===1&&u.searchParams.get('practice')==='1'&&u.searchParams.get('pid')==='2'&&/^[A-Za-z0-9_-]+$/.test(u.searchParams.get('gid')||'')],
 ['belatra',['belatragames.com'],u=>/^\/(?:en|es)\/games\/game\/[^/]+\/?$/.test(u.pathname)],
 ['bgaming',['demo.bgaming-network.com'],u=>/^\/play\/[^/]+\/FUN\/?$/.test(u.pathname)&&(!u.searchParams.has('server')||u.searchParams.get('server')==='demo')],
 ['rubyplay',['rubyplay.com','www.rubyplay.com'],u=>/^\/games\/[^/]+\/?$/.test(u.pathname)],
 ['yggdrasil',['yggdrasilgaming.com','www.yggdrasilgaming.com'],u=>/^\/games\/[^/]+\/?$/.test(u.pathname)],
 ['redtiger',['games.evolution.com'],u=>/^\/slots\/[^/]+\/?$/.test(u.pathname)],
 ['ka_gaming',['gamesdemo.kaga88.com'],u=>u.pathname==='/'&&u.searchParams.get('p')==='demo'&&/^[\w-]+$/.test(u.searchParams.get('g')||'')],
 ['nolimit_city',['playin.com'],u=>/^\/embed\/v1\/demo\/[^/]+\/?$/.test(u.pathname)],
 ['playtech',['cachedownload.playtechone.com'],u=>u.pathname==='/ngmdesktop/casinoclient.html'&&u.searchParams.get('real')==='0'&&u.searchParams.get('preferedmode')==='offline'&&/^[\w-]+$/.test(u.searchParams.get('game')||'')],
];
export const LOCAL_DEMO_PROVIDERS=[...new Set(['pragmatic',...rules.map(r=>r[0])])];
export const LOCAL_DEMO_HOSTS=[...DEMO_HOSTS,...rules.flatMap(r=>r[1])];
export function demoProvider(value){const u=new URL(value);if(DEMO_HOSTS.includes(u.hostname))return 'pragmatic';return rules.find(([,hosts])=>hosts.includes(u.hostname))?.[0]||'unknown';}
export function localDemoUrl(value){
 const u=new URL(value);
 if(u.protocol!=='https:'||u.username||u.password||u.port)throw Error('Expected an HTTPS public demo without embedded credentials');
 if(DEMO_HOSTS.includes(u.hostname))return demoUrl(value);
 if(!rules.some(([,hosts,accept])=>hosts.includes(u.hostname)&&accept(u)))throw Error('Unsupported public demo launch URL; catalog homepages are not game launches');
 return u.href;
}
export function validateLocalJob(job){for(const game of job?.games||[])localDemoUrl(game.url);return validateJob(job,LOCAL_DEMO_HOSTS);}
export function testerSpinLaunch(game){
 if(game.provider==='playtech'){
  if(!/^[\w-]+$/.test(game.symbol||''))throw Error('Missing Playtech demo launch identity');
  return localDemoUrl('https://cachedownload.playtechone.com/ngmdesktop/casinoclient.html?'+new URLSearchParams({game:game.symbol,preferedmode:'offline',real:'0'}));
 }
 return localDemoUrl(game.url);
}
