/// The headless engine: owns the catalog and the saved set, and serves the v1 API on loopback.
module libtoolbox.engine;

import core.thread : Thread;
import core.time : dur;
import std.algorithm : canFind, map;
import std.array : array, split;
import std.conv : to;
import std.file : exists, mkdirRecurse, remove, write;
import std.json;
import std.path : buildPath;
import std.process : environment, thisProcessID;
import std.socket;
import std.string : startsWith, strip, toLower;
import std.uri : decodeComponent;

import libtoolbox.catalog;
import libtoolbox.demo;
import libtoolbox.demoview;
import libtoolbox.httpd;
import libtoolbox.model;
import libtoolbox.paths;
import libtoolbox.store;
import libtoolbox.version_;

/// Origins allowed to call the API from a browser context.
string[] allowedOrigins(ushort port)
{
	auto p = port.to!string;
	string[] o = [
		"http://127.0.0.1:" ~ p, "http://localhost:" ~ p, "tauri://localhost",
		"http://tauri.localhost", "https://tauri.localhost"
	];
	foreach (x; environment.get("LIBTOOLBOX_ALLOWED_ORIGINS", "").split(","))
		if (x.strip.length)
			o ~= x.strip;
	return o;
}

/// Empty `status` when the request may proceed; otherwise a rejection.
Response guard(const Request r, ushort port)
{
	auto p = port.to!string;
	auto host = r.header("host").toLower;
	if (!(host == "127.0.0.1:" ~ p || host == "localhost:" ~ p || host == "[::1]:" ~ p))
		return err(421, "bad-host", "Host must be 127.0.0.1:" ~ p ~ " or localhost:" ~ p);
	auto origin = r.header("origin");
	if (origin.length && !allowedOrigins(port).canFind(origin))
		return err(403, "bad-origin", "Origin " ~ origin ~ " is not allowed");
	if (r.method == "POST")
	{
		if (!r.header(clientHeader).length)
			return err(403, "no-client", "mutating requests need the " ~ clientHeader ~ " header");
		if (!r.header("content-type").toLower.startsWith("application/json"))
			return err(415, "bad-content-type", "mutating requests need Content-Type: application/json");
	}
	return Response(0);
}

/// An error response in the v1 shape: `{"error":{"code":"...","message":"..."}}`.
Response err(int status, string code, string message)
{
	JSONValue j = JSONValue.emptyObject;
	j["error"] = JSONValue(["code": code, "message": message]);
	return Response(status, j.toString);
}

private Response ok(JSONValue j)
{
	return Response(200, j.toString);
}

/// The engine state and router. Requests are serialized: the data is small and local.
final class Engine
{
	private Catalog cat_;
	private SavedStore saved_;
	private ushort port_;
	private bool stop_;
	private Object lock_;
	private DemoManager demos_;
	private DemoViewManager views_;

	this(ushort port)
	{
		lock_ = new Object();
		port_ = port;
		cat_ = loadAll();
		saved_ = new SavedStore();
		demos_ = new DemoManager();
		views_ = new DemoViewManager();
	}

	bool stopRequested()
	{
		synchronized (lock_)
			return stop_;
	}

	/// Route one request. `guard` has already passed.
	Response handle(const Request r)
	{
		synchronized (lock_)
			return handleLocked(r);
	}

	private Response handleLocked(const Request r)
	{
		auto seg = r.path.split("/").map!(s => decodeSafe(s)).array;
		// "/v1/x/y" splits to ["", "v1", "x", "y"]
		if (seg.length < 3 || seg[0] != "" || seg[1] != "v1")
			return err(404, "not-found", "unknown path " ~ r.path);
		auto rest = seg[2 .. $];
		if (r.method == "GET")
			return get(r, rest);
		if (r.method == "POST")
			return post(r, rest);
		return err(404, "not-found", "unsupported method " ~ r.method);
	}

	private Response get(const Request r, string[] rest)
	{
		if (rest == ["engine"])
			return ok(engineInfo());
		if (rest == ["ecosystems"])
			return ok(ecosystems());
		if (rest == ["collections"])
		{
			JSONValue[] a;
			auto eco = r.param("ecosystem");
			foreach (c; cat_.collections)
				if (!eco.length || c.ecosystem == eco)
					a ~= collectionJson(c);
			return ok(JSONValue(["collections": JSONValue(a)]));
		}
		if (rest == ["libraries"])
		{
			JSONValue[] a;
			auto onlySaved = r.param("saved") == "true";
			foreach (ref l; cat_.search(r.param("ecosystem"), r.param("collection"), r.param("tag"), r.param("q")))
				if (!onlySaved || saved_.has(l.id))
					a ~= cardJson(l, saved_.has(l.id));
			return ok(JSONValue(["libraries": JSONValue(a)]));
		}
		if (rest.length == 2 && rest[0] == "libraries")
		{
			auto l = cat_.find(rest[1]);
			if (l is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			return ok(detailJson(*l, saved_.has(l.id), (string id) {
					auto o = cat_.find(id);
					return o is null ? "" : o.name;
				}));
		}
		if (rest == ["demos"])
			return ok(demos_.list());
		if (rest.length == 3 && rest[0] == "libraries" && rest[2] == "demo")
		{
			auto l = cat_.find(rest[1]);
			if (l is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			auto plan = planJson(l.id, l.demoRun);
			plan["state"] = demos_.status(l.id);
			return ok(plan);
		}
		if (rest.length == 3 && rest[0] == "demos" && rest[2] == "status")
			return ok(demos_.status(rest[1]));
		if (rest.length == 3 && rest[0] == "libraries" && rest[2] == "demo-view")
		{
			auto l = cat_.find(rest[1]);
			if (l is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			auto plan = viewPlanJson(l.id, l.name, l.demoView);
			plan["state"] = views_.status(l.id);
			return ok(plan);
		}
		if (rest.length >= 3 && rest[0] == "demo-views")
		{
			if (!validLibraryId(rest[1]))
				return err(400, "bad-id", "bad demo view id");
			if (rest.length == 3 && rest[2] == "status")
				return ok(views_.status(rest[1]));
			string problem;
			if (rest.length == 3 && rest[2] == "styles")
			{
				auto j = views_.styleFiles(rest[1], r.param("theme"), problem);
				if (problem.length)
					return err(409, "not-running", problem);
				return ok(j);
			}
			if (rest.length == 3 && rest[2] == "render")
			{
				auto j = views_.renderImage(rest[1], problem);
				if (problem.length)
					return err(404, "no-render", problem);
				return ok(j);
			}
			if (rest.length == 3 && rest[2] == "manifest")
			{
				auto j = views_.manifestJson(rest[1], problem);
				if (problem.length)
					return err(404, "no-manifest", problem);
				return ok(j);
			}
		}
		if (rest == ["saved"])
		{
			JSONValue[] a;
			foreach (id; saved_.ids)
				if (auto l = cat_.find(id))
					a ~= cardJson(*l, true);
			JSONValue j = JSONValue.emptyObject;
			j["ids"] = JSONValue(saved_.ids.map!(i => JSONValue(i)).array);
			j["libraries"] = JSONValue(a);
			return ok(j);
		}
		return err(404, "not-found", "unknown route GET " ~ r.path);
	}

	private Response post(const Request r, string[] rest)
	{
		if (rest.length == 3 && rest[0] == "libraries" && (rest[2] == "save" || rest[2] == "unsave"))
		{
			if (cat_.find(rest[1]) is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			auto changed = rest[2] == "save" ? saved_.add(rest[1]) : saved_.remove_(rest[1]);
			JSONValue j = JSONValue.emptyObject;
			j["id"] = rest[1];
			j["saved"] = rest[2] == "save";
			j["changed"] = changed;
			return ok(j);
		}
		if (rest.length == 3 && rest[0] == "libraries" && rest[2] == "demo-start")
		{
			auto l = cat_.find(rest[1]);
			if (l is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			if (!validLibraryId(l.id))
				return err(400, "bad-id", "library id cannot be used as a folder name");
			auto why = validateDemo(l.demoRun);
			if (why.length)
				return err(409, "no-demo", why);
			if (!confirmed(r.body_))
			{
				auto plan = planJson(l.id, l.demoRun);
				auto e = err(428, "confirmation-required", "Nothing ran. Confirm the commands first, then send {\"confirm\": true}.");
				auto j = parseJSON(e.body_);
				j["plan"] = plan;
				return Response(428, j.toString);
			}
			auto busy = demos_.start(l.id, l.demoRun);
			if (busy.length)
				return err(409, "busy", busy);
			return Response(202, demos_.status(l.id).toString);
		}
		if (rest.length == 3 && rest[0] == "demos" && rest[2] == "stop")
		{
			if (!validLibraryId(rest[1]))
				return err(400, "bad-id", "bad demo id");
			return ok(demos_.stop(rest[1]));
		}
		if (rest.length == 3 && rest[0] == "demos" && rest[2] == "cleanup")
		{
			if (!validLibraryId(rest[1]))
				return err(400, "bad-id", "bad demo id");
			if (!confirmed(r.body_))
				return err(428, "confirmation-required", "Cleanup deletes the sandbox folder. Send {\"confirm\": true}.");
			return ok(demos_.cleanup(rest[1]));
		}
		if (rest.length == 3 && rest[0] == "libraries" && rest[2] == "demo-view-start")
		{
			auto l = cat_.find(rest[1]);
			if (l is null)
				return err(404, "not-found", "no library with id " ~ rest[1]);
			if (!validLibraryId(l.id))
				return err(400, "bad-id", "library id cannot be used as a folder name");
			auto why = validateView(l.demoView);
			if (why.length)
				return err(409, "no-demo-view", why);
			if (!confirmed(r.body_))
			{
				auto plan = viewPlanJson(l.id, l.name, l.demoView);
				auto e = err(428, "confirmation-required", "Nothing ran. Confirm the commands first, then send {\"confirm\": true}.");
				auto j = parseJSON(e.body_);
				j["plan"] = plan;
				return Response(428, j.toString);
			}
			auto busy = views_.start(l.id, l.name, l.demoView);
			if (busy.length)
				return err(409, "busy", busy);
			return Response(202, views_.status(l.id).toString);
		}
		if (rest.length == 3 && rest[0] == "demo-views")
		{
			if (!validLibraryId(rest[1]))
				return err(400, "bad-id", "bad demo view id");
			if (rest[2] == "stop")
				return ok(views_.stop(rest[1]));
			if (rest[2] == "cleanup")
			{
				if (!confirmed(r.body_))
					return err(428, "confirmation-required", "Cleanup deletes the sandbox folder. Send {\"confirm\": true}.");
				return ok(views_.cleanup(rest[1]));
			}
			JSONValue body;
			try
				body = r.body_.strip.length ? parseJSON(r.body_) : JSONValue.emptyObject;
			catch (Exception)
				return err(400, "bad-json", "the body is not valid JSON");
			string field(string k)
			{
				auto v = k in body;
				return v !is null && v.type == JSONType.string ? v.str : "";
			}
			if (rest[2] == "theme")
			{
				auto problem = views_.setTheme(rest[1], field("theme"));
				if (problem.length)
					return err(409, "theme", problem);
				return ok(views_.status(rest[1]));
			}
			if (rest[2] == "style")
			{
				auto rv = "revert" in body;
				bool revert = rv !is null && rv.type == JSONType.true_;
				auto problem = views_.saveStyle(rest[1], field("file"), field("text"), revert);
				if (problem.length)
					return err(409, "style", problem);
				return ok(views_.status(rest[1]));
			}
		}
		if (rest == ["sync"])
		{
			cat_ = loadAll();
			return ok(engineInfo());
		}
		if (rest == ["engine", "stop"])
		{
			demos_.stopAll();
			views_.stopAll();
			stop_ = true;
			return ok(JSONValue(["stopping": true]));
		}
		return err(404, "not-found", "unknown route POST " ~ r.path);
	}

	private JSONValue engineInfo()
	{
		JSONValue j = JSONValue.emptyObject;
		j["schema"] = "library-toolbox/engine@1";
		j["name"] = appName;
		j["version"] = appVersion;
		j["pid"] = thisProcessID;
		j["port"] = port_;
		j["stateDir"] = stateDir();
		j["libraries"] = cat_.libraries.length;
		j["warnings"] = JSONValue(cat_.warnings.map!(w => JSONValue(w)).array);
		size_t[string] byProvider;
		foreach (l; cat_.libraries)
			byProvider[l.provider]++;
		JSONValue[] ps;
		foreach (k, v; byProvider)
			ps ~= JSONValue(["id": JSONValue(k), "libraries": JSONValue(v)]);
		j["providers"] = JSONValue(ps);
		return j;
	}

	private JSONValue ecosystems()
	{
		JSONValue[] a;
		foreach (e; cat_.ecosystems)
		{
			JSONValue o = JSONValue.emptyObject;
			o["id"] = e.id;
			o["name"] = e.name;
			o["summary"] = e.summary;
			size_t n;
			foreach (l; cat_.libraries)
				if (l.ecosystem == e.id)
					n++;
			o["libraries"] = n;
			JSONValue[] cs;
			foreach (c; cat_.collections)
				if (c.ecosystem == e.id)
					cs ~= collectionJson(c);
			o["collections"] = JSONValue(cs);
			a ~= o;
		}
		return JSONValue(["ecosystems": JSONValue(a)]);
	}

	private JSONValue collectionJson(const Collection c)
	{
		JSONValue o = JSONValue.emptyObject;
		o["id"] = c.id;
		o["ecosystem"] = c.ecosystem;
		o["name"] = c.name;
		o["summary"] = c.summary;
		size_t n;
		foreach (l; cat_.libraries)
			if (l.collections.canFind(c.id))
				n++;
		o["libraries"] = n;
		return o;
	}
}

private string decodeSafe(string s)
{
	try
		return decodeComponent(s);
	catch (Exception)
		return s;
}

/// True when the JSON body has "confirm": true.
private bool confirmed(string body_)
{
	if (!body_.strip.length)
		return false;
	try
	{
		auto j = parseJSON(body_);
		if (j.type != JSONType.object)
			return false;
		auto c = "confirm" in j;
		return c !is null && c.type == JSONType.true_;
	}
	catch (Exception)
		return false;
}

/// Serve until `engine.stopRequested`. Blocks. Writes `engine.json` while up.
void serve(Engine engine, ushort port)
{
	auto listener = new TcpSocket();
	listener.setOption(SocketOptionLevel.SOCKET, SocketOption.REUSEADDR, true);
	listener.bind(new InternetAddress("127.0.0.1", port));
	listener.listen(16);
	auto info = buildPath(stateDir(), "engine.json");
	mkdirRecurse(stateDir());
	JSONValue j = JSONValue.emptyObject;
	j["pid"] = thisProcessID;
	j["port"] = port;
	j["version"] = appVersion;
	write(info, j.toPrettyString ~ "\n");
	scope (exit)
	{
		engine.demos_.stopAll();
		engine.views_.stopAll();
		if (exists(info))
			remove(info);
		listener.close();
	}
	auto set = new SocketSet();
	while (!engine.stopRequested)
	{
		set.reset();
		set.add(listener);
		// wake up twice a second to notice a stop request
		if (Socket.select(set, null, null, dur!"msecs"(500)) <= 0)
			continue;
		startConnection(engine, listener.accept(), port);
	}
}

/// Serve one connection on its own thread. The socket is a parameter on purpose: a delegate created in
/// the accept loop would share the loop's single client variable (D closures capture the enclosing
/// frame, not each iteration), so concurrent connections closed each other's sockets: resets and hangs.
private void startConnection(Engine engine, Socket client, ushort port)
{
	new Thread({
		scope (exit)
			client.close();
			try
			{
				Request req;
				if (!readRequest(client, req))
					return;
				auto g = guard(req, port);
				writeResponse(client, g.status != 0 ? g : engine.handle(req));
			}
			catch (Exception)
			{
			}
		}).start();
}

unittest
{
	import std.file : rmdirRecurse, tempDir;
	import std.uuid : randomUUID;

	auto d = buildPath(tempDir, "libtoolbox-engine-test-" ~ randomUUID().toString);
	environment["LIBTOOLBOX_STATE_DIR"] = d;
	scope (exit)
	{
		environment.remove("LIBTOOLBOX_STATE_DIR");
		if (exists(d))
			rmdirRecurse(d);
	}
	auto e = new Engine(17399);
	Request mk(string m, string p, string q = "")
	{
		Request r;
		r.method = m;
		r.path = p;
		r.query = q;
		return r;
	}

	auto libs = parseJSON(e.handle(mk("GET", "/v1/libraries", "q=scroll")).body_);
	assert(libs["libraries"].array.length == 2);
	auto one = e.handle(mk("GET", "/v1/libraries/scrollama"));
	assert(one.status == 200);
	auto d1 = parseJSON(one.body_);
	assert(d1["related"][0]["id"].str == "react-scrollama" && d1["related"][0]["known"].boolean);
	assert(d1["registries"][0]["install"]["pnpm"].str == "pnpm add scrollama");
	assert(e.handle(mk("GET", "/v1/libraries/nope")).status == 404);
	assert(e.handle(mk("POST", "/v1/libraries/pretext/save")).status == 200);
	auto s = parseJSON(e.handle(mk("GET", "/v1/saved")).body_);
	assert(s["ids"].array.length == 1 && s["libraries"][0]["saved"].boolean);
	assert(parseJSON(e.handle(mk("GET", "/v1/libraries", "saved=true")).body_)["libraries"].array.length == 1);
	assert(e.handle(mk("GET", "/v1/engine")).status == 200);
	assert(e.handle(mk("GET", "/nope")).status == 404);

	// guard
	auto good = mk("GET", "/v1/engine");
	good.headers["host"] = "127.0.0.1:17399";
	assert(guard(good, 17399).status == 0);
	good.headers["host"] = "evil.example:17399";
	assert(guard(good, 17399).status == 421);
	auto post = mk("POST", "/v1/sync");
	post.headers["host"] = "localhost:17399";
	assert(guard(post, 17399).status == 403);
	post.headers["x-libtoolbox-client"] = "test";
	assert(guard(post, 17399).status == 415);
	post.headers["content-type"] = "application/json";
	assert(guard(post, 17399).status == 0);
	post.headers["origin"] = "https://evil.example";
	assert(guard(post, 17399).status == 403);
}

// Regression: connections that arrive together each get their own answer. The accept loop once shared one
// socket variable between the connection threads, so a burst of requests (the window's first screen) ended in
// resets and hung requests while one request at a time worked.
unittest
{
	import core.time : seconds;
	import std.file : rmdirRecurse, tempDir;
	import std.parallelism : taskPool;
	import std.range : iota;
	import std.uuid : randomUUID;

	static string rawGet(ushort port, string method, string path)
	{
		try
		{
			auto s = new TcpSocket();
			scope (exit)
				s.close();
			s.setOption(SocketOptionLevel.SOCKET, SocketOption.RCVTIMEO, 10.seconds);
			s.connect(new InternetAddress("127.0.0.1", port));
			auto req = method ~ " " ~ path ~ " HTTP/1.1\r\nHost: 127.0.0.1:" ~ port.to!string ~ "\r\n"
				~ "X-LibToolbox-Client: unittest\r\nContent-Type: application/json\r\n"
				~ "Content-Length: 2\r\nConnection: close\r\n\r\n" ~ (method == "POST" ? "{}" : "");
			if (method != "POST")
				req = method ~ " " ~ path ~ " HTTP/1.1\r\nHost: 127.0.0.1:" ~ port.to!string ~ "\r\n"
					~ "Connection: close\r\n\r\n";
			s.send(req);
			string all;
			ubyte[4096] buf;
			while (true)
			{
				auto n = s.receive(buf[]);
				if (n <= 0)
					break;
				all ~= cast(string) buf[0 .. n].idup;
			}
			return all;
		}
		catch (Exception e)
			return "exception: " ~ e.msg;
	}

	auto d = buildPath(tempDir, "libtoolbox-serve-test-" ~ randomUUID().toString);
	mkdirRecurse(d);
	scope (exit)
	{
		environment.remove("LIBTOOLBOX_STATE_DIR");
		if (exists(d))
			rmdirRecurse(d);
	}
	environment["LIBTOOLBOX_STATE_DIR"] = d;
	enum ushort port = 17421;
	auto e = new Engine(port);
	auto srv = new Thread({ serve(e, port); });
	srv.start();
	scope (exit)
	{
		foreach (_; 0 .. 20)
		{
			if (rawGet(port, "POST", "/v1/engine/stop").startsWith("HTTP/1.1 200"))
				break;
			Thread.sleep(dur!"msecs"(200));
		}
		srv.join();
	}
	foreach (_; 0 .. 50)
	{
		if (rawGet(port, "GET", "/v1/engine").startsWith("HTTP/1.1 200"))
			break;
		Thread.sleep(dur!"msecs"(100));
	}
	immutable paths = ["/v1/engine", "/v1/ecosystems", "/v1/libraries", "/v1/saved"];
	foreach (round; 0 .. 5)
	{
		auto answers = new string[32];
		foreach (i; taskPool.parallel(iota(32), 1))
			answers[i] = rawGet(port, "GET", paths[i % paths.length]);
		foreach (i, a; answers)
			assert(a.startsWith("HTTP/1.1 200"),
				paths[i % paths.length] ~ " in round " ~ round.to!string ~ " answered: "
					~ (a.length > 80 ? a[0 .. 80] : a));
	}
}
