module app;

import std.stdio : stderr;

import prohelp.config : InterceptConfig;
import prohelp.intercept : intercept, interceptHelp;

import libtoolbox.cli : EngineUnavailable, run, UsageException;

private immutable string embeddedHelpKdl = import("help.kdl");

int main(string[] args)
{
	auto helpCfg = InterceptConfig.fromContent(embeddedHelpKdl, "help.kdl");
	if (args.length < 2)
	{
		intercept([args[0], "-help"], helpCfg);
		return 0;
	}
	auto helpResult = interceptHelp(args, helpCfg);
	if (helpResult.consumed)
		return helpResult.exitCode;
	try
		return run(args);
	catch (UsageException e)
	{
		stderr.writeln("library: ", e.msg);
		return 2;
	}
	catch (EngineUnavailable e)
	{
		stderr.writeln("library: ", e.msg);
		return 3;
	}
	catch (Exception e)
	{
		stderr.writeln("library: ", e.msg);
		return 1;
	}
}