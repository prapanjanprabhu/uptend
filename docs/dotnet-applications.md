# .NET applications

Uptend deploys, scales and heals .NET web applications on Windows and Linux
servers, with `runtime: dotnet` in the `windows` or `linux_systemd` section
of [`uptend.yaml`](uptend-yaml.md). It covers:

| Application | Where it runs | How |
|---|---|---|
| ASP.NET Core (MVC, Razor Pages, Web API, minimal APIs, Blazor Server) from source | Windows and Linux | Built with an Uptend-managed .NET SDK (`dotnet publish`) |
| ASP.NET Core already published (`dotnet publish` output) | Windows and Linux | Run as it is, nothing is built |
| ASP.NET Core behind IIS | Windows with IIS | `hosting: iis`, through the ASP.NET Core Module |
| .NET Framework 4.x sites (Web Forms, MVC 5, Web API 2) | Windows with IIS | `hosting: iis`, from the published site folder |

The .NET versions Uptend offers are 8.0, 9.0, 10.0 and 11.0. 8.0 and 9.0 are
past their end of support and get no security fixes, so they are offered
only for projects that cannot move yet. 10.0 is the long-term-support
release and the suggested default.

## uptend.yaml

```yaml
# ASP.NET Core from source, as a Windows service (or a systemd unit on Linux)
windows:                          # or linux_systemd:
  runtime: dotnet
  dotnet_version: "10.0"          # unset: the version the project targets
  project_file: src/Shop.Web      # unset: the one project, or the one web project
  # build_configuration: Release  # unset: Release

# Published ASP.NET Core output, run as it is
windows:
  runtime: dotnet
  entry_assembly: publish/Shop.dll

# ASP.NET Core under IIS (Windows only)
windows:
  runtime: dotnet
  hosting: iis
  project_file: src/Shop.Web

# A .NET Framework site under IIS (Windows only)
windows:
  runtime: dotnet
  hosting: iis
  site_dir: publish               # the folder with web.config and bin
```

| Field | Meaning |
|---|---|
| `dotnet_version` | The Uptend-managed .NET to build and run with: `8.0`, `9.0`, `10.0` or `11.0`. `10`, `net10.0` and an SDK version such as `10.0.405` all mean `10.0`. Unset: the project's `TargetFramework`, or the version published output was built for. |
| `project_file` | The `.csproj`, `.fsproj` or `.vbproj` to publish, or its folder. Not a solution: a solution can hold several projects. Unset: the one project in the source, or the one web project among several. |
| `entry_assembly` | For published output: the application's `.dll`, next to its `.runtimeconfig.json`. Nothing is built. |
| `build_configuration` | The configuration to publish. Unset: `Release`. |
| `hosting` | `service` (the default): each instance is a Windows service or systemd unit the Agent runs. `iis`: each instance is an IIS site (Windows only). |
| `site_dir` | With `hosting: iis`: the published site folder IIS serves, such as a .NET Framework site's. Not together with `project_file` or `entry_assembly`. Unset: a .NET Framework site at the top of the source is found on its own. |

Paths are relative to the source and written with forward slashes. The
Python and Node.js fields are dropped from a .NET application, and
`static_dir` too; `media_dir` is shared storage kept across releases only
when you set it.

## The Uptend-managed .NET SDK

The first deploy that needs a .NET version downloads the official SDK from
`builds.dotnet.microsoft.com`, checks it against a SHA-512 pinned in the
Agent, and unpacks it under the Agent's data folder
(`C:\ProgramData\Uptend\dotnet\`, `/var/lib/uptend/dotnet/`). Nothing on the
server changes: any .NET already installed is neither used nor touched, and
applications can use different versions side by side. The SDK includes the
ASP.NET Core runtime, so the same folder runs the instances.

Builds run with telemetry off, no first-run setup, no global tools and no
build servers left behind, and with NuGet's package and HTTP caches in the
Agent's data folder, shared by every application on the server. Platforms:
Windows x64, Linux x64 and Linux ARM64 (glibc; Alpine Linux is not
supported).

## Deploying

For `hosting: service` and for ASP.NET Core under IIS, `deploy_release`
runs:

1. `snapshot` — copies the source, leaving out `bin`, `obj`, `.vs` and
   `TestResults` when it builds.
2. `dotnet` — installs the Uptend-managed .NET on first use (skipped for a
   self-contained build, which carries its own runtime).
3. `restore` — `dotnet restore`, with the application's secrets in the
   environment so a private NuGet feed's credentials can come from there.
4. `publish` — `dotnet publish --configuration Release --no-self-contained`
   into the release's `.publish` folder. `bin` and `obj` are then removed
   from the release.
5. `shared_dirs` — the shared log folder, and `media_dir` when set.
6. `verify` — the application is there (a `.dll` with its
   `.runtimeconfig.json`), fits the .NET it will run on (respecting
   `RollForward`), and `appsettings.json` does not pin `Kestrel:Endpoints`.
7. `web_config` — under IIS only: see below.

Before the long build, the Agent reads the project's target frameworks and
stops early with a clear message for a project it cannot run: a class
library, a .NET Framework project, or a target `dotnet_version` does not
match. A project with several targets is built for the one matching
`dotnet_version`.

Published output skips `restore` and `publish`. No command text ever comes
from the Control Plane: it names a version, a project, an assembly and a
configuration, and the Agent runs `dotnet` with fixed arguments.

## Running as a service

Each instance runs `dotnet <App>.dll` (or a self-contained build's own
executable) under the Agent's instance host, as a Windows service under
`NT AUTHORITY\LocalService`, or a systemd unit as `uptend-app` on Linux.
Its environment:

| Variable | Value |
|---|---|
| The application's secrets | as stored, for example `ConnectionStrings__Default` |
| `ASPNETCORE_URLS`, `URLS` | `http://0.0.0.0:<instance port>` (both, because a `urls` key in appsettings.json wins over the first but not the second) |
| `PORT` | the instance's port |
| `ASPNETCORE_ENVIRONMENT`, `DOTNET_ENVIRONMENT` | `Production`, unless the secrets set either |
| `DOTNET_ROOT` | the Uptend-managed .NET |

ASP.NET Core listens on that address by itself. Store connection strings as
secrets named like `ConnectionStrings__Default`: .NET reads
`ConnectionStrings:Default` from it. Forwarded headers are not trusted by
default; an application behind the Uptend gateway that needs the client's
address or scheme enables `UseForwardedHeaders`.

## Running under IIS

With `hosting: iis`, each instance is its own IIS site, named after the
instance (`Uptend-<app>-<port>`) and bound to the instance's port on every
address, with its own application pool of the same name. Starting an
instance creates or replaces both, so a retried start (and self-healing)
converges; stopping it removes them, with any per-site settings.

**What the server needs:**

- IIS; version 10 or later (Windows Server 2016 and later, or Windows
  10/11) to pass the application its secrets. On Windows Server:
  `Install-WindowsFeature Web-Server`.
- For a .NET Framework site: ASP.NET 4.8 in IIS
  (`Install-WindowsFeature Web-Asp-Net45`).
- For ASP.NET Core: the ASP.NET Core Module, which the ASP.NET Core Hosting
  Bundle installs (any version from 6.0 on). The application itself still
  runs on the Uptend-managed .NET: the server needs no other .NET runtime.

Validation checks for each of these on the server before anything is
deployed, and says what to install.

**The application pool** runs as its own `ApplicationPoolIdentity`, with
the user profile loaded (ASP.NET Core keeps its data-protection keys
there). It starts with IIS and is never stopped when idle or recycled on a
timer, like an instance run as a service: Uptend's health checks restart it
if it stops answering. A .NET Framework site's pool loads the v4.0 CLR; an
ASP.NET Core pool loads none. IIS's own rapid-fail protection still stops a
pool that keeps crashing, and self-healing then recreates it.

**Permissions:** `IIS_IUSRS` (every application pool's identity is a member
while it runs) gets modify access to the application's folder, and read
access to the Uptend-managed .NET for ASP.NET Core. The site's anonymous
requests run as its application pool's identity rather than IIS's shared
`IUSR` account, so no other account needs access to the folder.

**Settings:** the application's secrets become the application pool's
environment variables. ASP.NET Core reads them as usual
(`ConnectionStrings__Default`); IIS tells it where to listen, so no address
is set. A .NET Framework site reads them with
`Environment.GetEnvironmentVariable`, or maps them onto `appSettings` and
`connectionStrings` in web.config with the
`Microsoft.Configuration.ConfigurationBuilders.Environment` package, so
nothing secret has to stay in web.config or the repository.

**web.config for ASP.NET Core:** the `web_config` deploy step points the
`<aspNetCore>` element at what the instance runs: the Uptend-managed
`dotnet.exe` with `.\App.dll`, or a self-contained build's executable.
Everything else in the file stays as written, including `hostingModel`
(in-process by default). A release without a web.config gets the one
`dotnet publish` writes. The module's stdout log settings are removed from
web.config, because each instance sets its own.

**Logs:** the instance's stdout is IIS's request log for its site (W3C
format, in `shared\logs\<instance>.iis\`; IIS writes it about once a
minute). Its stderr is an ASP.NET Core application's console output, from
the ASP.NET Core Module (`shared\logs\<instance>.stdout_*.log`; the newest
20 are kept). A .NET Framework site has no console: its unhandled errors
are in the Windows Application event log.

### Deploying a .NET Framework site

Uptend does not build .NET Framework projects: they need Visual Studio's
build tools. Publish the site to a folder instead, and deploy that folder:

- In Visual Studio: **Publish > Folder**.
- Or on a build machine:
  `msbuild Shop.csproj /p:Configuration=Release /p:DeployOnBuild=true /p:WebPublishMethod=FileSystem /p:PublishUrl=publish`

Commit the folder (or point a folder source at it) and set
`site_dir: publish`. A release of a .NET Framework site runs `snapshot`,
`shared_dirs` and `verify` (web.config is well-formed XML and is not ASP.NET
Core's; the assemblies in `bin` are counted), with `dotnet`, `restore` and
`publish` skipped. Folder analysis recognises a published site (web.config
with assemblies in `bin`) and a .NET Framework project, and fills in
`hosting: iis` and `site_dir`.

## Folder analysis

Analyzing a folder or repository finds the project to build (the web
project among several), what kind of application it is (ASP.NET Core,
Blazor WebAssembly, worker service, console application, class library,
.NET Framework), and the .NET version from the project's `TargetFramework`,
`Directory.Build.props` or `global.json`. It lists the settings the code
reads that belong in the secret store, from
`Environment.GetEnvironmentVariable`, `GetConnectionString`,
`Configuration["..."]` and `GetValue<T>`, and the connection strings and
secret-looking keys in appsettings.json, and warns about passwords kept in
appsettings.json or web.config.

## Network

The first deploy of each .NET version needs `builds.dotnet.microsoft.com`.
`dotnet restore` needs `api.nuget.org` (or the feeds in the project's
`nuget.config`). See [`firewall-and-network.md`](firewall-and-network.md).

## Agent version

Agents that report the `dotnet_runtime` feature run .NET applications, and
those that report `iis_hosting` run them under IIS. Saving works with any
Agent, but validating, deploying, updating or scaling on an older one is
refused with a request to update it.

## Limits

- .NET Framework projects are deployed from their published output; Uptend
  does not run MSBuild.
- Under IIS, each instance is a plain HTTP site on its own port behind the
  Uptend gateway; HTTPS bindings, host names and Windows authentication are
  not configured by Uptend.
- IIS 8.5 and earlier (Windows Server 2012 R2) cannot pass environment
  variables to an application pool, so an application with secrets needs
  IIS 10.
