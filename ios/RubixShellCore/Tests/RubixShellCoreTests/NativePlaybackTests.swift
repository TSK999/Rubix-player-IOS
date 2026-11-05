import Foundation
import XCTest
import AVFAudio
@testable import RubixShellCore
final class MemorySessionVault: SessionVault, @unchecked Sendable {
 private let lock=NSLock();private var values:[String:SessionSecret]=[:]
 func read(origin:String)throws->SessionSecret?{lock.lock();defer{lock.unlock()};return values[origin]}
 func write(_ value:SessionSecret)throws{lock.lock();values[value.origin]=value;lock.unlock()}
 func remove(origin:String)throws{lock.lock();values.removeValue(forKey:origin);lock.unlock()}
}
final class FixtureURLProtocol: URLProtocol, @unchecked Sendable {
 struct Reply {var status=200;var headers:[String:String]=["Content-Type":"application/json"];var body=Data();var delay=0.0}
 static let lock=NSLock();static var handler:((URLRequest)throws->Reply)?;static var requests:[URLRequest]=[]
 private let stopLock=NSLock();private var stopped=false
 override class func canInit(with request:URLRequest)->Bool{true}
 override class func canonicalRequest(for request:URLRequest)->URLRequest{request}
 override func startLoading(){
  Self.lock.lock();Self.requests.append(request);let handler=Self.handler;Self.lock.unlock()
  do{guard let reply=try handler?(request)else{throw URLError(.cannotConnectToHost)}
   let deliver={ [weak self] in guard let self=self else{return};self.stopLock.lock();let stopped=self.stopped;self.stopLock.unlock();guard !stopped else{return}
    let response=HTTPURLResponse(url:self.request.url!,statusCode:reply.status,httpVersion:"HTTP/1.1",headerFields:reply.headers)!
    self.client?.urlProtocol(self,didReceive:response,cacheStoragePolicy:.notAllowed);self.client?.urlProtocol(self,didLoad:reply.body);self.client?.urlProtocolDidFinishLoading(self)
   }
   if reply.delay>0{DispatchQueue.global().asyncAfter(deadline:.now()+reply.delay,execute:deliver)}else{deliver()}
  }catch{client?.urlProtocol(self,didFailWithError:error)}
 }
 override func stopLoading(){stopLock.lock();stopped=true;stopLock.unlock()}
}
final class NativeProxyTests:XCTestCase {
 let origin="https://music.example.ts.net:8443",token=String(repeating:"t",count:43),csrf=String(repeating:"c",count:43),namespace=String(repeating:"a",count:64)
 var folder:URL!,http:NativeHTTP!,cache:NativeCache!,vault:MemorySessionVault!,proxy:NativeProxy!
 override func setUpWithError()throws{
  folder=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);let config=URLSessionConfiguration.ephemeral;config.protocolClasses=[FixtureURLProtocol.self]
  http=try NativeHTTP(staging:folder.appendingPathComponent("staging"),configuration:config);cache=try NativeCache(root:folder.appendingPathComponent("cache"));vault=MemorySessionVault();proxy=try NativeProxy(origin:origin,vault:vault,http:http,cache:cache)
  FixtureURLProtocol.lock.lock();FixtureURLProtocol.requests=[];FixtureURLProtocol.handler=nil;FixtureURLProtocol.lock.unlock()
 }
 override func tearDownWithError()throws{http.shutdown();try? FileManager.default.removeItem(at:folder)}
 func json(_ value:[String:Any])->Data{try! JSONSerialization.data(withJSONObject:value)}
 func loginReply()->FixtureURLProtocol.Reply{.init(headers:["Content-Type":"application/json","Set-Cookie":"__Host-rubix=\(token); HttpOnly; SameSite=Strict; Path=/; Secure; Max-Age=604800"],body:json(["authenticated":true,"username":"listener","namespace":namespace,"csrf":csrf]))}
 func authenticate()async throws{FixtureURLProtocol.handler={_ in self.loginReply()};let result=try await proxy.login(username:"listener",password:"fixture-only");XCTAssertEqual(result.status,"authenticated")}
 func testLoginUsesNativeOriginAndKeychainContractWithoutPersistingPassword()async throws{
  try await authenticate();let request=try XCTUnwrap(FixtureURLProtocol.requests.first)
  XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"),origin);XCTAssertEqual(request.value(forHTTPHeaderField:"X-Rubix-Client"),"1");XCTAssertNil(request.value(forHTTPHeaderField:"Cookie"))
  let stored=try XCTUnwrap(vault.read(origin:origin));XCTAssertEqual(stored.cookie,token);XCTAssertEqual(stored.csrf,csrf)
  let state=await proxy.state();XCTAssertFalse(String(decoding:try JSONEncoder().encode(state),as:UTF8.self).contains(token));XCTAssertFalse(String(decoding:try JSONEncoder().encode(stored),as:UTF8.self).contains("fixture-only"))
 }
 func testLibraryAndMutationsUseNativeCookieAndCSRF()async throws{
  try await authenticate();FixtureURLProtocol.handler={request in XCTAssertEqual(request.value(forHTTPHeaderField:"Cookie"),"__Host-rubix="+self.token)
   if request.httpMethod=="POST"{XCTAssertEqual(request.value(forHTTPHeaderField:"X-Rubix-CSRF"),self.csrf);XCTAssertEqual(request.value(forHTTPHeaderField:"Origin"),self.origin);XCTAssertEqual(request.url?.path,"/api/navidrome/star")}
   return .init(body:self.json(["status":"ok","albumList2":["album":[]]]))}
  _=try await proxy.metadata(endpoint:"getAlbumList2",params:[["size","6"],["type","newest"]]);_=try await proxy.metadata(endpoint:"star",params:[["id","one"]]);XCTAssertEqual(FixtureURLProtocol.requests.count,3)
 }
 func testRestorePingsNavidromeAndOfflineFallbackUsesCachedAccount()async throws{
  try await authenticate();FixtureURLProtocol.handler={request in if request.url?.path=="/api/auth/session"{return .init(body:self.json(["authenticated":true,"namespace":self.namespace,"csrf":self.csrf]))};return .init(body:self.json(["status":"ok","albumList2":["album":[["id":"one","name":"Actual fixture"]]]]))}
  let restored=try await proxy.restore();XCTAssertEqual(restored.status,"authenticated");XCTAssertTrue(FixtureURLProtocol.requests.contains{$0.url?.path=="/api/navidrome/ping"})
  let before=try await proxy.metadata(endpoint:"getAlbumList2",params:[["size","6"]]);FixtureURLProtocol.handler={_ in throw URLError(.notConnectedToInternet)}
  let offline=try await proxy.restore();XCTAssertEqual(offline.status,"offline");let after=try await proxy.metadata(endpoint:"getAlbumList2",params:[["size","6"]]);XCTAssertEqual(after,before)
 }
 func testExpiredSessionRemovesSecretsAndLogoutRemovesOfflineAccount()async throws{
  try await authenticate();FixtureURLProtocol.handler={_ in .init(status:401,body:self.json(["error":"ignored upstream text"]))}
  let state=try await proxy.restore();XCTAssertEqual(state.status,"offline");XCTAssertNotNil(state.namespace);XCTAssertEqual(try vault.read(origin:origin)?.cookie,"")
  try await proxy.logout();let after=await proxy.state();XCTAssertEqual(after.status,"signed-out");XCTAssertNil(try vault.read(origin:origin))
 }
 func testMetadataBoundsAndRedirectRejection()async throws{
  try await authenticate();FixtureURLProtocol.handler={_ in .init(status:302,headers:["Location":"https://other.example.ts.net:8443"])}
  do{_=try await proxy.metadata(endpoint:"ping",params:[]);XCTFail("Redirect accepted")}catch{XCTAssertEqual(error as? NativeError,.invalidResponse)}
  FixtureURLProtocol.handler={_ in .init(body:Data(repeating:65,count:100))};do{_=try await http.send(URLRequest(url:URL(string:origin+"/api/test")!),limit:32);XCTFail("Oversized metadata accepted")}catch{XCTAssertEqual(error as? NativeError,.invalidResponse)}
 }
 func testCancellationCannotCancelFollowingLoginOrReturnOldAccountData()async throws{
  try await authenticate();FixtureURLProtocol.handler={_ in .init(body:self.json(["status":"ok"]),delay:0.5)}
  let old=Task{try await self.proxy.metadata(endpoint:"ping",params:[])};try await Task.sleep(nanoseconds:20_000_000)
  try await proxy.configure(origin:"https://new.example.ts.net:8443");FixtureURLProtocol.handler={_ in self.loginReply()}
  let result=try await proxy.login(username:"second",password:"fixture-only");XCTAssertEqual(result.username,"second");do{_=try await old.value;XCTFail("Old account response returned")}catch{}
 }
 func testInvalidParametersAndHostCannotEscapeProxyPolicy()throws{
  for endpoint in ["../auth/login","download","getMusicDirectory"]{XCTAssertThrowsError(try NativeRequestPolicy.validate(endpoint,[]))}
  XCTAssertThrowsError(try NativeRequestPolicy.validate("getAlbumList2",[["size","501"]]));XCTAssertThrowsError(try NativeRequestPolicy.validateID("../audio.flac"));XCTAssertThrowsError(try NativeRequestPolicy.validate("star",[["password","no"]]))
  XCTAssertThrowsError(try NativeProxy(origin:"http://127.0.0.1:3000",vault:vault,http:http,cache:cache))
 }
}
final class NativeCacheTests:XCTestCase{
 func testAccountIsolationAtomicAudioAndBoundedEviction()async throws{
  let folder=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:folder)}
  let cache=try NativeCache(root:folder.appendingPathComponent("cache"),budget:80),first=NativeCache.account(origin:"https://one.ts.net:8443",namespace:"a"),second=NativeCache.account(origin:"https://one.ts.net:8443",namespace:"b")
  let temp=folder.appendingPathComponent("fixture.part");try Data(repeating:1,count:40).write(to:temp);_=try await cache.adopt(temp,account:first,key:"same:original")
  let other=try await cache.file(account:second,key:"same:original",kind:"audio");XCTAssertNil(other);XCTAssertFalse(FileManager.default.fileExists(atPath:temp.path))
  _=try await cache.store(Data(repeating:2,count:60),account:second,key:"metadata",kind:"metadata");let bytes=await cache.usage();XCTAssertLessThanOrEqual(bytes,80)
  let evicted=try await cache.file(account:first,key:"same:original",kind:"audio");XCTAssertNil(evicted)
 }
}
final class NativeAudioTests:XCTestCase{
 func fixture(_ suffix:String)throws->URL{try XCTUnwrap(Bundle.module.url(forResource:"tone",withExtension:suffix,subdirectory:"Fixtures"))}
 func testRealMP3AndFLACPreserveTheirMeasuredSourceFrequenciesThroughOneNativeSource()throws{
  let driver=NativeAudioDriver(offline:true);defer{driver.close()}
  for suffix in ["mp3","flac"]{try driver.open(fixture(suffix),time:0,completion:{});try driver.play(volume:1);let rate=try XCTUnwrap(driver.facts).sampleRate
   let samples=try driver.renderSamplesForTesting(Int(rate)),usable=Array(samples.dropFirst(4096));let rms=sqrt(usable.reduce(0.0){$0+Double($1*$1)}/Double(usable.count))
   let crossings=zip(usable,usable.dropFirst()).filter{$0.0<=0 && $0.1>0}.count,frequency=Double(crossings)*rate/Double(usable.count)
   // Existing E2E fixtures are 220 Hz MP3 and 330 Hz FLAC, independently
   // verified by decoding their file bytes. A one-second zero-crossing window
   // has roughly 1.1 Hz resolution after decoder priming is discarded.
   XCTAssertGreaterThan(rms,0.01);XCTAssertEqual(frequency,suffix == "mp3" ? 220 : 330,accuracy:2);XCTAssertEqual(driver.sourceCount,1)
   _=try driver.renderSamplesForTesting(Int((driver.duration-1)*rate)+8192)
   let ended=driver.position();XCTAssertTrue(ended.isFinite);XCTAssertGreaterThanOrEqual(ended,0);XCTAssertLessThanOrEqual(ended,driver.duration)
  }
 }
 func testPauseSeekSourceTimeDurationAndRepeatedChangesKeepOneNode()throws{
  let driver=NativeAudioDriver(offline:true);defer{driver.close()};let url=try fixture("flac");try driver.open(url,time:0,completion:{});try driver.play(volume:0.75)
  let rate=try XCTUnwrap(driver.facts).sampleRate,duration=driver.duration;_=try driver.renderSamplesForTesting(Int(rate/2));driver.pause();let paused=driver.position()
  XCTAssertFalse(driver.engine.isRunning);XCTAssertGreaterThan(paused,0.3);XCTAssertEqual(driver.position(),paused,accuracy:0.001)
  try driver.seek(2,completion:{});try driver.play(volume:0.75);_=try driver.renderSamplesForTesting(Int(rate/2));XCTAssertEqual(driver.position(),2.5,accuracy:0.1);XCTAssertEqual(driver.duration,duration,accuracy:0.001)
  for _ in 0..<20{try driver.open(url,time:0,completion:{});XCTAssertEqual(driver.sourceCount,1)}
 }
}
#if os(macOS)
private final class AudioFixtureServer {
 let process=Process();let url:URL
 init(file:URL)throws{
  let output=Pipe();process.standardOutput=output;process.standardError=Pipe();process.executableURL=URL(fileURLWithPath:"/usr/bin/python3")
  process.arguments=["-u","-c","""
  import http.server,sys,time
  data=open(sys.argv[1],'rb').read()
  class Handler(http.server.BaseHTTPRequestHandler):
      def log_message(self,*args): pass
      def do_GET(self):
          self.send_response(200)
          self.send_header('Content-Type','audio/mpeg')
          self.send_header('Content-Length',str(len(data)))
          self.end_headers()
          try:
              for offset in range(0,len(data),8192):
                  self.wfile.write(data[offset:offset+8192]); self.wfile.flush(); time.sleep(.01)
          except (BrokenPipeError,ConnectionResetError): pass
  server=http.server.ThreadingHTTPServer(('127.0.0.1',0),Handler)
  print(server.server_address[1],flush=True)
  server.serve_forever()
  """,file.path];try process.run();var line=Data()
  for _ in 0..<12{let value=output.fileHandleForReading.readData(ofLength:1);if value.isEmpty || value==Data([10]){break};line.append(value)}
  guard let port=Int(String(decoding:line,as:UTF8.self)),(1...65535).contains(port)else{process.terminate();throw NativeError.storage};url=URL(string:"http://127.0.0.1:\(port)/tone.mp3")!
 }
 deinit{if process.isRunning{process.terminate()}}
}
private final class DownloadProgress:@unchecked Sendable{
 private let lock=NSLock();private var value:(Int64,Int64?)?
 func record(_ bytes:Int64,_ total:Int64?){lock.lock();value=(bytes,total);lock.unlock()}
 func read()->(Int64,Int64?)?{lock.lock();defer{lock.unlock()};return value}
}
final class NativeDownloadTests:XCTestCase{
 func testRealURLSessionDownloadsToDiskWithProgressBoundsAndCancellation()async throws{
  let file=try XCTUnwrap(Bundle.module.url(forResource:"tone",withExtension:"mp3",subdirectory:"Fixtures")),server=try AudioFixtureServer(file:file)
  let folder=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:folder)}
  let http=try NativeHTTP(staging:folder);defer{http.shutdown();withExtendedLifetime(server){}}
  let progress=DownloadProgress();let response=try await http.send(URLRequest(url:server.url),limit:1024*1024,download:true,progress:{progress.record($0,$1)})
  XCTAssertTrue(response.data.isEmpty,"Audio must stay off the data/JS bridge");let downloaded=try XCTUnwrap(response.file)
  XCTAssertEqual(try Data(contentsOf:downloaded),try Data(contentsOf:file));let measured=try XCTUnwrap(progress.read());XCTAssertEqual(measured.0,Int64(try Data(contentsOf:file).count));XCTAssertEqual(measured.1,measured.0)
  try FileManager.default.removeItem(at:downloaded)
  do{_=try await http.send(URLRequest(url:server.url),limit:32,download:true);XCTFail("Unbounded download accepted")}catch{XCTAssertEqual(error as? NativeError,.oversized)}
  let pending=Task{try await http.send(URLRequest(url:server.url),limit:1024*1024,download:true)};try await Task.sleep(nanoseconds:20_000_000);pending.cancel()
  do{_=try await pending.value;XCTFail("Cancelled audio returned")}catch{}
  XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath:folder.path).isEmpty)
 }
}
#endif
final class NativePlayerTests:XCTestCase{
 func waitFor(_ player:NativePlayer,condition:(NativePlaybackState)->Bool)async throws->NativePlaybackState{
  for _ in 0..<200{let value=await player.snapshot();if condition(value){return value};try await Task.sleep(nanoseconds:25_000_000)}
  let last=await player.snapshot()
  XCTFail("Native playback did not reach expected state: status=\(last.status), index=\(last.index), time=\(last.time), error=\(last.error ?? "none")");throw NativeError.audioUnavailable
 }
 func setup(_ folder:URL)async throws->(NativeCache,NativeHTTP,NativeProxy,String){
  let cache=try NativeCache(root:folder.appendingPathComponent("cache")),vault=MemorySessionVault(),origin="https://music.example.ts.net:8443",namespace=String(repeating:"a",count:64)
  try vault.write(SessionSecret(origin:origin,username:"listener",namespace:namespace,cookie:"",csrf:""));let http=try NativeHTTP(staging:folder.appendingPathComponent("staging")),proxy=try NativeProxy(origin:origin,vault:vault,http:http,cache:cache);_=try await proxy.restore()
  return(cache,http,proxy,NativeCache.account(origin:origin,namespace:namespace))
 }
 func add(_ id:String,suffix:String,folder:URL,cache:NativeCache,account:String)async throws{
  let source=try XCTUnwrap(Bundle.module.url(forResource:"tone",withExtension:suffix,subdirectory:"Fixtures")),temporary=folder.appendingPathComponent(id+".part");try FileManager.default.copyItem(at:source,to:temporary);_=try await cache.adopt(temporary,account:account,key:id+":original")
 }
 func testNativeCompletionAdvancesQueueAndRestoresPausedWithoutAutoplay()async throws{
  let folder=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:folder)}
  let(cache,http,proxy,account)=try await setup(folder);defer{http.shutdown()}
  for id in ["one","two"]{try await add(id,suffix:"flac",folder:folder,cache:cache,account:account)}
  let persistence=folder.appendingPathComponent("state"),player=NativePlayer(proxy:proxy,cache:cache,persistence:persistence,makeDriver:{NativeAudioDriver(offline:true)})
  await player.activateAccount();try await player.loadQueue([NativeTrack(id:"one",title:"One"),NativeTrack(id:"two",title:"Two")],index:0,quality:"original")
  let first=try await waitFor(player){$0.status=="playing"};XCTAssertTrue(first.fromCache);let rate=try XCTUnwrap(first.delivered).sampleRate
  _=try await player.renderSamplesForTesting(Int(first.duration*rate)+8192);let second=try await waitFor(player){$0.status=="playing" && $0.index==1};XCTAssertEqual(second.current?.track.id,"two")
  let count=await player.sourceCountForTesting();XCTAssertEqual(count,1);try await player.seek(2);_=try await player.renderSamplesForTesting(Int(rate/2));await player.pause()
  let paused=await player.snapshot();XCTAssertEqual(paused.time,2.5,accuracy:0.1)
  let restored=NativePlayer(proxy:proxy,cache:cache,persistence:persistence,makeDriver:{NativeAudioDriver(offline:true)});await restored.activateAccount();let reopened=await restored.snapshot()
  XCTAssertEqual(reopened.status,"paused");XCTAssertEqual(reopened.index,1);XCTAssertEqual(reopened.time,paused.time,accuracy:0.001)
  let restoredCount=await restored.sourceCountForTesting();XCTAssertEqual(restoredCount,0,"Startup must not create an engine or autoplay");await player.stop();await restored.stop()
 }
 func testQueueDuplicatesShuffleRemovalAndPendingLoadCancellationRemainNative()async throws{
  let folder=FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString);defer{try? FileManager.default.removeItem(at:folder)}
  let(cache,http,proxy,account)=try await setup(folder);defer{http.shutdown()};try await add("two",suffix:"mp3",folder:folder,cache:cache,account:account)
  let player=NativePlayer(proxy:proxy,cache:cache,persistence:folder.appendingPathComponent("state"),makeDriver:{NativeAudioDriver(offline:true)});await player.activateAccount()
  try await player.loadQueue([NativeTrack(id:"missing",title:"Unavailable"),NativeTrack(id:"two",title:"Cached")],index:0,quality:"original");try await player.next()
  _=try await waitFor(player){$0.status=="playing" && $0.current?.track.id=="two"};await player.pause();try await player.enqueue([NativeTrack(id:"two",title:"Duplicate")],next:true)
  let before=await player.snapshot();XCTAssertEqual(Set(before.queue.map(\.key)).count,3);await player.setShuffle(true);await player.setShuffle(false)
  let after=await player.snapshot();XCTAssertEqual(after.queue,before.queue);try await player.remove(before.queue[0].key)
  let removed=await player.snapshot();XCTAssertEqual(removed.current?.key,before.current?.key);await player.clear(upcomingOnly:true);let cleared=await player.snapshot();XCTAssertEqual(cleared.queue.count,1)
  await player.reset();let empty=await player.snapshot();XCTAssertTrue(empty.queue.isEmpty);XCTAssertEqual(empty.status,"idle")
 }
}

#if os(macOS)
private actor DownloadingAudioSource: NativeAudioSource {
    let cache: NativeCache; let http: NativeHTTP; let url: URL; let namespace: String
    private var requests = 0
    init(cache: NativeCache, http: NativeHTTP, url: URL, account: String) { self.cache = cache; self.http = http; self.url = url; namespace = account }
    func account() -> String { namespace }
    func count() -> Int { requests }
    func audio(track: NativeTrack, quality: String, progress: @escaping @Sendable (Int64,Int64?) -> Void) async throws -> (URL,Bool) {
        if let file = try await cache.file(account:namespace,key:track.id+":"+quality,kind:"audio") { return (file,true) }
        requests += 1
        let response = try await http.send(URLRequest(url:url),limit:NativeCache.maximumTrack,download:true,progress:progress)
        let file = try XCTUnwrap(response.file)
        defer { try? FileManager.default.removeItem(at:file) }
        try Task.checkCancellation()
        return (try await cache.adopt(file,account:namespace,key:track.id+":"+quality),false)
    }
}
private final class PlaybackEvents: @unchecked Sendable {
    private let lock = NSLock(); private var values: [NativePlaybackState] = []
    func append(_ value: NativePlaybackState) { lock.lock(); values.append(value); lock.unlock() }
    func read() -> [NativePlaybackState] { lock.lock(); defer { lock.unlock() }; return values }
}
final class NativeBackgroundTests: XCTestCase {
    func waitFor(_ player: NativePlayer, condition: (NativePlaybackState) -> Bool) async throws -> NativePlaybackState {
        for _ in 0..<200 { let state = await player.snapshot(); if condition(state) { return state }; try await Task.sleep(nanoseconds:25_000_000) }
        XCTFail("Hidden native queue failed to advance"); throw NativeError.audioUnavailable
    }
    func testHiddenQueueContinuesThroughThreeTracksIncludingRealUncachedDownloads() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at:folder) }
        let file = try XCTUnwrap(Bundle.module.url(forResource:"tone",withExtension:"mp3",subdirectory:"Fixtures")), server = try AudioFixtureServer(file:file)
        let cache = try NativeCache(root:folder.appendingPathComponent("cache")), http = try NativeHTTP(staging:folder.appendingPathComponent("transfers"))
        defer { http.shutdown(); withExtendedLifetime(server) {} }
        let account = NativeCache.account(origin:"fixture",namespace:"background")
        let temporary = folder.appendingPathComponent("first.part"); try FileManager.default.copyItem(at:file,to:temporary)
        _ = try await cache.adopt(temporary,account:account,key:"one:original")
        let source = DownloadingAudioSource(cache:cache,http:http,url:server.url,account:account)
        let player = NativePlayer(proxy:source,cache:cache,persistence:folder.appendingPathComponent("state"),makeDriver:{NativeAudioDriver(offline:true)})
        await player.activateAccount(); let ui = PlaybackEvents(), system = PlaybackEvents()
        await player.setVisible(false); await player.setListener { ui.append($0) }; await player.setSystemListener { system.append($0) }
        try await player.loadQueue(["one","two","three"].map { NativeTrack(id:$0,title:$0) },index:0,quality:"original")
        for index in 0..<3 {
            let state = try await waitFor(player) { $0.status == "playing" && $0.index == index }
            let samples = try await player.renderSamplesForTesting(Int(state.duration * state.delivered!.sampleRate) + 16384)
            XCTAssertGreaterThan(samples.map { abs($0) }.max() ?? 0,0.01)
            let count = await player.sourceCountForTesting(); XCTAssertEqual(count,1)
        }
        _ = try await waitFor(player) { $0.status == "stopped" }
        let count = await source.count(); XCTAssertEqual(count,2,"The uncached files must actually download once each")
        XCTAssertTrue(ui.read().isEmpty,"Hidden native playback must not require WebView events")
        XCTAssertEqual(Set(system.read().filter { $0.status == "playing" }.map(\.index)),Set([0,1,2]))
        await player.setVisible(true); XCTAssertFalse(ui.read().isEmpty); await player.stop()
    }
}
#endif

extension NativePlayerTests {
    func testInterruptionsOnlyResumeWhenSystemAllowsAndUserHasNotPaused() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at:folder) }
        let (cache,http,proxy,account) = try await setup(folder); defer { http.shutdown() }
        try await add("one",suffix:"flac",folder:folder,cache:cache,account:account)
        let player = NativePlayer(proxy:proxy,cache:cache,persistence:folder.appendingPathComponent("state"),makeDriver:{NativeAudioDriver(offline:true)})
        await player.activateAccount(); try await player.loadQueue([NativeTrack(id:"one",title:"One")],index:0,quality:"original")
        _ = try await waitFor(player) { $0.status == "playing" }
        await player.interruptionBegan(); var value = await player.snapshot(); XCTAssertEqual(value.status,"paused")
        try await player.interruptionEnded(shouldResume:false); value = await player.snapshot(); XCTAssertEqual(value.status,"paused")
        try await player.play(); await player.interruptionBegan(); try await player.interruptionEnded(shouldResume:true)
        value = await player.snapshot(); XCTAssertEqual(value.status,"playing")
        await player.interruptionBegan(); await player.pause(); try await player.interruptionEnded(shouldResume:true)
        value = await player.snapshot(); XCTAssertEqual(value.status,"paused")
        try await player.play(); await player.interruptionBegan(); await player.stop(); try await player.interruptionEnded(shouldResume:true)
        value = await player.snapshot(); XCTAssertEqual(value.status,"stopped")
        var audio = NativeAudioSettings(); audio.speed = 0.8; audio.eqEnabled = true; audio.gains[0] = 6; audio.preamp = -6
        try await player.applyPreferences(volume:0.6,quality:"original",audio:audio,revision:10)
        try await player.applyPreferences(volume:0.1,quality:"original",revision:9)
        value = await player.snapshot(); XCTAssertEqual(value.audio,audio); XCTAssertEqual(value.volume,0.6,accuracy:0.001)
        await player.stop()
    }
}


extension NativePlayerTests {
    func testOutputConfigurationRecoveryPreservesPositionAndAudioSettingsWithoutAutoplayAfterPause() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString); defer { try? FileManager.default.removeItem(at:folder) }
        let (cache,http,proxy,account) = try await setup(folder); defer { http.shutdown() }
        try await add("one",suffix:"flac",folder:folder,cache:cache,account:account)
        let player = NativePlayer(proxy:proxy,cache:cache,persistence:folder.appendingPathComponent("state"),makeDriver:{NativeAudioDriver(offline:true)})
        await player.activateAccount()
        var audio = NativeAudioSettings(); audio.speed = 0.8; audio.eqEnabled = true; audio.preamp = -6
        try await player.applyPreferences(volume:0.6,quality:"original",audio:audio,revision:1)
        try await player.loadQueue([NativeTrack(id:"one",title:"One")],index:0,quality:"original")
        _ = try await waitFor(player) { $0.status == "playing" }
        _ = try await player.renderSamplesForTesting(48000)
        let before = await player.snapshot()
        await player.stopOutputForTesting(); try await player.recoverOutputConfiguration()
        let recovered = try await waitFor(player) { $0.status == "playing" }
        XCTAssertEqual(recovered.time,before.time,accuracy:0.05); XCTAssertEqual(recovered.audio,audio)
        let count = await player.sourceCountForTesting(); XCTAssertEqual(count,1)
        await player.pause(); await player.stopOutputForTesting(); try await player.recoverOutputConfiguration()
        let paused = await player.snapshot(); XCTAssertEqual(paused.status,"paused")
        await player.stop()
    }
}
