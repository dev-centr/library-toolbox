module app;

import std.stdio : stderr;

import prohelp.config : InterceptConfig;
import prohelp.intercept : intercept;

import libtoolbox.cli : EngineUnavailable, run, UsageException;

private immutable string embeddedHelpSdl = import("help.sdl");

int main(string[] args)
{
	auto helpCfg = InterceptConfig.fromContent(embeddedHelpSdl, "help.sdl");
	if (args.length < 2)
	{
		intercept([args[0], "?"], helpCfg);
		return 0;
	}
	if (intercept(args, helpCfg))
		return 0;
	try
		return run(args);
	catch (UsageException e)
	{
		stderr.writeln("libtoolbox: ", e.msg);
		return 2;
	}
	catch (EngineUnavailable e)
	{
		stderr.writeln("libtoolbox: ", e.msg);
		return 3;
	}
	catch (Exception e)
	{
		stderr.writeln("libtoolbox: ", e.msg);
		return 1;
	}
}