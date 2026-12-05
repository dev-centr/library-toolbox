/// Where the engine keeps its state and which port it listens on.
module libtoolbox.paths;

import std.conv : to;
import std.path : buildPath;
import std.process : environment;

/// Default loopback port of the engine's HTTP API.
enum ushort defaultPort = 17380;

/// Name of the header every mutating request must carry.
enum string clientHeader = "X-LibToolbox-Client";

/// Directory for `engine.json`, `saved.json`, the provider cache, and user catalogs.
string stateDir()
{
	auto o = environment.get("LIBTOOLBOX_STATE_DIR", "");
	if (o.length)
		return o;
	version (Windows)
	{
		auto base = environment.get("LOCALAPPDATA", "");
		if (!base.length)
			base = buildPath(environment.get("USERPROFILE", "."), "AppData", "Local");
		return buildPath(base, "DevCentr", "LibraryToolbox");
	}
	else
	{
		auto x = environment.get("XDG_STATE_HOME", "");
		if (x.length)
			return buildPath(x, "library-toolbox");
		return buildPath(environment.get("HOME", "."), ".local", "state", "library-toolbox");
	}
}

/// HTTP port; `LIBTOOLBOX_HTTP_PORT` overrides. 0 is not allowed (the desktop needs a known port).
ushort httpPort()
{
	auto v = environment.get("LIBTOOLBOX_HTTP_PORT", "");
	if (v.length)
	{
		try
		{
			auto p = v.to!ushort;
			if (p != 0)
				return p;
		}
		catch (Exception)
		{
		}
	}
	return defaultPort;
}