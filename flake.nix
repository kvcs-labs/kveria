{
  description = "Kveria monorepo development environment and CLI dev wrapper";

  inputs.nixpkgs.url = "github:NixOS/nixpkgs/nixos-unstable";

  outputs =
    { self, nixpkgs }:
    let
      systems = [
        "x86_64-linux"
        "aarch64-linux"
        "x86_64-darwin"
        "aarch64-darwin"
      ];
      forAllSystems = f: nixpkgs.lib.genAttrs systems (system: f nixpkgs.legacyPackages.${system});
    in
    {
      devShells = forAllSystems (
        pkgs:
        let
          linuxGuiLibs = pkgs.lib.optionals pkgs.stdenv.isLinux (
            with pkgs;
            [
              alsa-lib
              at-spi2-atk
              cairo
              cups
              dbus
              electron
              expat
              glib
              gtk3
              libdrm
              libxkbcommon
              mesa
              nspr
              nss
              pango
              udev
            ]
          );
        in
        {
          default = pkgs.mkShell {
            packages =
              with pkgs;
              [
                actionlint
                bun
                codeql
                git
                jq
                just
                lefthook
                nodejs_26
              ]
              ++ linuxGuiLibs;

            LD_LIBRARY_PATH = pkgs.lib.optionalString pkgs.stdenv.isLinux (pkgs.lib.makeLibraryPath linuxGuiLibs);
            ELECTRON_SKIP_BINARY_DOWNLOAD = "1";
            PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD = "1";

            shellHook = ''
              echo "Kveria dev shell: bun $(bun --version), node $(node --version)"
            '';
          };
        }
      );

      packages = forAllSystems (pkgs: {
        default = pkgs.writeShellApplication {
          name = "kveria-dev";
          runtimeInputs = [
            pkgs.bun
            pkgs.nodejs_26
          ];
          text = ''
            exec bun "$@"
          '';
        };
      });

      formatter = forAllSystems (pkgs: pkgs.nixfmt-rfc-style);
    };
}
