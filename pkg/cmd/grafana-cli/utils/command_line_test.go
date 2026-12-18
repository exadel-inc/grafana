package utils

import (
	"os"
	"testing"

	"github.com/stretchr/testify/require"
	"github.com/urfave/cli/v2"
)

func TestPluginDirectory(t *testing.T) {
	tests := []struct {
		name string
		args []string
		env  map[string]string
		want string
	}{
		{name: "flag default", want: "/default"},
		{name: "pluginsDir flag", args: []string{"--pluginsDir=/flag", "--configOverrides=cfg:default.paths.plugins=/override"}, env: map[string]string{"GF_PATHS_PLUGINS": "/env"}, want: "/flag"},
		{name: "GF_PLUGIN_DIR", env: map[string]string{"GF_PLUGIN_DIR": "/plugin-dir", "GF_PATHS_PLUGINS": "/env"}, want: "/plugin-dir"},
		{name: "default override", args: []string{"--configOverrides=cfg:default.paths.data=/data cfg:default.paths.plugins=/override"}, want: "/override"},
		{name: "GF_PATHS_PLUGINS", env: map[string]string{"GF_PATHS_PLUGINS": "/env"}, want: "/env"},
		{name: "GF_PATHS_PLUGINS over default override", args: []string{"--configOverrides=cfg:default.paths.plugins=/override"}, env: map[string]string{"GF_PATHS_PLUGINS": "/env"}, want: "/env"},
		{name: "override over GF_PATHS_PLUGINS", args: []string{"--configOverrides=cfg:paths.plugins=/override"}, env: map[string]string{"GF_PATHS_PLUGINS": "/env"}, want: "/override"},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			for _, k := range []string{"GF_PLUGIN_DIR", "GF_PATHS_PLUGINS"} {
				t.Setenv(k, "") // restores the original value after the test
				require.NoError(t, os.Unsetenv(k))
			}
			for k, v := range tt.env {
				t.Setenv(k, v)
			}

			var got string
			app := &cli.App{
				Flags: []cli.Flag{
					&cli.StringFlag{Name: "configOverrides"},
					&cli.StringFlag{Name: "pluginsDir", Value: "/default", EnvVars: []string{"GF_PLUGIN_DIR"}},
				},
				Action: func(c *cli.Context) error {
					got = (&ContextCommandLine{c}).PluginDirectory()
					return nil
				},
			}
			require.NoError(t, app.Run(append([]string{"grafana"}, tt.args...)))
			require.Equal(t, tt.want, got)
		})
	}
}
