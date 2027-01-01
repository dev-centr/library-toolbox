module app;

import std.stdio : stderr;
import dui.cli_launch : CliLaunchSpec;
import dui.window.cli_launch_window : runCliWithLaunchWindow;
import tgc.gcobj;

import prohelp.config : InterceptConfig;
import prohelp.intercept : intercept, interceptHelp;

import libtoolbox.cli : EngineUnavailable, run, UsageException;

private immutable string embeddedHelpKdl = import("help.kdl");

int main(string[] args)
{
	CliLaunchSpec spec;
	spec.toolName = "Library Toolbox";
	spec.designatedGuiTitle = "Library Toolbox";
	return runCliWithLaunchWindow(spec, () => runLibraryCli(args));
}

int runLibraryCli(string[] args)
{
	auto helpCfg = InterceptConfig.fromContent(embeddedHelpKdl, "help.kdl");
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