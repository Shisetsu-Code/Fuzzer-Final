import test from 'node:test';
import assert from 'node:assert/strict';
import {localDemoUrl,validateLocalJob,demoProvider,testerSpinLaunch} from '../shared/local-demo.js';
import {manifest} from '../coordinator/store.mjs';

const demos=[
 ['playngo','https://released.playngonetwork.com/casino/ContainerLauncher?channel=desktop&demo=2&gid=towerruntreasuresteps&lang=en_GB&pid=2&practice=1'],
 ['pragmatic','https://www.pragmaticplay.com/en/games/gates-of-olympus/'],
 ['belatra','https://belatragames.com/es/games/game/africa-gold-2'],
 ['bgaming','https://demo.bgaming-network.com/play/AlohaKingElvis/FUN?server=demo'],
 ['rubyplay','https://rubyplay.com/games/diamond-explosion-candy/'],
 ['yggdrasil','https://yggdrasilgaming.com/games/badger-miners/'],
 ['redtiger','https://games.evolution.com/slots/dragon-pearl/'],
 ['ka_gaming','https://gamesdemo.kaga88.com/?g=BlazingBuffalo&p=demo'],
 ['nolimit_city','https://playin.com/embed/v1/demo/CrazyExGirlfriend'],
 ['playtech','https://cachedownload.playtechone.com/ngmdesktop/casinoclient.html?game=gpas_boom_pop&preferedmode=offline&real=0'],
];
test('Play n GO launches must explicitly use the public practice mode',()=>{
 for(const url of ['https://released.playngonetwork.com/casino/ContainerLauncher?gid=test&pid=2&practice=0','https://released.playngonetwork.com/casino/ContainerLauncher?gid=test&pid=2','https://released.playngonetwork.com/casino/ContainerLauncher?gid=test&pid=2&practice=1&practice=0'])assert.throws(()=>localDemoUrl(url));
});
test('local visual manifest accepts identified public demos from every available provider',()=>{
 for(const [provider,url] of demos){assert.equal(demoProvider(url),provider);assert.equal(localDemoUrl(url),url);const m=manifest({games:[url]},{validate:validateLocalJob});assert.equal(m.games[0].url,url);}
});
test('local provider policy rejects real-money modes, generic catalogs, credentials and lookalike hosts',()=>{
 for(const url of ['https://www.playtechone.com/','https://www.gamesglobal.com/Products','https://playin.com/embed/v1/real/Crazy','https://demo.bgaming-network.com/play/Fruit/REAL?server=real','https://gamesdemo.kaga88.com/?g=Fish&p=real','https://cachedownload.playtechone.com/ngmdesktop/casinoclient.html?game=test&preferedmode=offline&real=1','https://user:pass@rubyplay.com/games/test/','https://rubyplay.com.evil.test/games/test/','http://rubyplay.com/games/test/','https://rubyplay.com/login'])assert.throws(()=>localDemoUrl(url),undefined,url);
});
test('BGaming FUN links without the optional server parameter are still explicit demos',()=>{
 assert.equal(localDemoUrl('https://demo.bgaming-network.com/play/ChickenFire/FUN'),'https://demo.bgaming-network.com/play/ChickenFire/FUN');
 assert.throws(()=>localDemoUrl('https://demo.bgaming-network.com/play/ChickenFire/FUN?server=real'));
});
test('Tester Spin Playtech catalog identities resolve to separate offline demo launches',()=>{
 const a=testerSpinLaunch({provider:'playtech',symbol:'gpas_boom_pop',url:'https://www.playtechone.com/'});
 const b=testerSpinLaunch({provider:'playtech',symbol:'ashabw',url:'https://www.playtechone.com/'});
 assert.notEqual(a,b);assert.equal(new URL(a).searchParams.get('real'),'0');assert.equal(new URL(b).searchParams.get('game'),'ashabw');
 assert.throws(()=>testerSpinLaunch({provider:'games_global',url:'https://www.gamesglobal.com/Products',symbol:'GoldBlitz'}),/demo.*launch/i);
});

test('ELK official catalog and explicit publisher demo launch are local demo entries',()=>{
 assert.equal(demoProvider(localDemoUrl('https://www.elk-studios.com/games/arbitrary-game/')),'elk');
 assert.equal(demoProvider(localDemoUrl('https://gamelauncher-stage.contentmedia.eu/1.0/game/?gameid=12345&operatorid=44&mode=demo')),'elk');
 for(const url of ['https://www.elk-studios.com/','https://www.elk-studios.com/account/','https://gamelauncher-stage.contentmedia.eu/1.0/game/?gameid=12345&operatorid=44&mode=real','https://gamelauncher-stage.contentmedia.eu/1.0/game/?gameid=12345&operatorid=44&mode=demo&mode=real'])assert.throws(()=>localDemoUrl(url));
});
