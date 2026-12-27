// Builds Gremlin's private copy of the project into a small program without a window.
using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEngine;

public static class GremlinBuild
{
    public static void Run()
    {
        string[] args = Environment.GetCommandLineArgs();
        string output = args[Array.IndexOf(args, "-gremlinOut") + 1];
        List<string> scenes = EditorBuildSettings.scenes.Where(s => s.enabled && File.Exists(s.path)).Select(s => s.path).ToList();
        foreach (string s in args[Array.IndexOf(args, "-gremlinLevels") + 1].Split('|')) if (s != "" && !scenes.Contains(s) && File.Exists(s)) scenes.Add(s);
        BuildTarget target = Application.platform == RuntimePlatform.OSXEditor ? BuildTarget.StandaloneOSX : Application.platform == RuntimePlatform.LinuxEditor ? BuildTarget.StandaloneLinux64 : BuildTarget.StandaloneWindows64;
        // Its own name, so that nothing is written where the real game keeps its saves.
        PlayerSettings.companyName = "gremlin-test";
        PlayerSettings.productName = Path.GetFileName(Directory.GetCurrentDirectory());
        PlayerSettings.SplashScreen.show = false;
        PlayerSettings.runInBackground = true;
        PlayerSettings.gcIncremental = false;
        PlayerSettings.forceSingleInstance = false;
        PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, ScriptingImplementation.Mono2x);
        PlayerSettings.SetManagedStrippingLevel(NamedBuildTarget.Standalone, ManagedStrippingLevel.Disabled);
        BuildReport r = BuildPipeline.BuildPlayer(new BuildPlayerOptions { scenes = scenes.ToArray(), locationPathName = output, target = target, targetGroup = BuildTargetGroup.Standalone, options = args.Contains("-gremlinDebug") ? BuildOptions.Development : BuildOptions.None });
        if (r.summary.result != BuildResult.Succeeded) { Debug.LogError("Gremlin build failed"); EditorApplication.Exit(1); }
    }
}
