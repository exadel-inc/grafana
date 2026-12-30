//go:build linux || darwin

package dashboards

import (
	"os"
	"path/filepath"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/mock"
	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/infra/log"
	"github.com/grafana/grafana/pkg/services/dashboards"
	"github.com/grafana/grafana/pkg/setting"
)

var (
	symlinkedFolder = "testdata/test-dashboards/symlink"
)

func TestProvisionedSymlinkedFolder(t *testing.T) {
	cfg := &config{
		Name:    "Default",
		Type:    "file",
		OrgID:   1,
		Folder:  "",
		Options: map[string]any{"path": symlinkedFolder},
	}

	reader, err := NewDashboardFileReader(cfg, log.New("test-logger"), nil, nil, nil, setting.NewCfg())
	if err != nil {
		t.Error("expected err to be nil")
	}

	want, err := filepath.Abs(symlinkedFolder)
	require.NoError(t, err)

	resolvedPath := reader.resolvedPath()
	assert.Equal(t, want, resolvedPath)
}

func TestSymlinkSwapKeepsProvisionedDashboards(t *testing.T) {
	dir := t.TempDir()
	dashboardJSON, err := os.ReadFile(filepath.Join(containingID, "dashboard1.json"))
	require.NoError(t, err)
	for _, target := range []string{"foo", "bar"} {
		require.NoError(t, os.Mkdir(filepath.Join(dir, target), 0o750))
		require.NoError(t, os.WriteFile(filepath.Join(dir, target, "dashboard1.json"), dashboardJSON, 0o600)) //nolint:gosec // test-only path under t.TempDir()
	}
	link := filepath.Join(dir, "grafana")
	require.NoError(t, os.Symlink("foo", link))

	cfg := &config{Name: "Default", Type: "file", OrgID: 1, Options: map[string]any{"path": link}}
	fakeService := &dashboards.FakeDashboardProvisioning{}
	defer fakeService.AssertExpectations(t)
	reader, err := NewDashboardFileReader(cfg, log.New("test-logger"), fakeService, nil, nil, setting.NewCfg())
	require.NoError(t, err)

	var saved *dashboards.DashboardProvisioning
	fakeService.On("GetProvisionedDashboardData", mock.Anything, "Default").Return(nil, nil).Once()
	fakeService.On("SaveProvisionedDashboard", mock.Anything, mock.Anything, mock.Anything).
		Run(func(args mock.Arguments) { saved = args.Get(2).(*dashboards.DashboardProvisioning) }).
		Return(&dashboards.Dashboard{ID: 1}, nil).Once()
	require.NoError(t, reader.walkDisk(t.Context()))
	require.Equal(t, filepath.Join(link, "dashboard1.json"), saved.ExternalID)

	require.NoError(t, os.Remove(link))
	require.NoError(t, os.Symlink("bar", link))

	saved.DashboardID = 1
	fakeService.On("GetProvisionedDashboardData", mock.Anything, "Default").
		Return([]*dashboards.DashboardProvisioning{saved}, nil).Once()
	// no DeleteProvisionedDashboard or SaveProvisionedDashboard expected: the dashboard is unchanged
	require.NoError(t, reader.walkDisk(t.Context()))
}

func TestSymlinkResolvedExternalIDIsMigrated(t *testing.T) {
	cfg := &config{Name: "Default", Type: "file", OrgID: 1, Options: map[string]any{"path": symlinkedFolder}}
	fakeService := &dashboards.FakeDashboardProvisioning{}
	reader, err := NewDashboardFileReader(cfg, log.New("test-logger"), fakeService, nil, nil, setting.NewCfg())
	require.NoError(t, err)

	legacyPath, err := filepath.Abs(filepath.Join(containingID, "dashboard1.json"))
	require.NoError(t, err)
	fakeService.On("GetProvisionedDashboardData", mock.Anything, "Default").
		Return([]*dashboards.DashboardProvisioning{{Name: "Default", ExternalID: legacyPath, CheckSum: "abc"}}, nil).Once()

	byPath, err := reader.getProvisionedDashboardsByPath(t.Context(), fakeService, "Default")
	require.NoError(t, err)

	expected := filepath.Join(reader.resolvedPath(), "dashboard1.json")
	require.Contains(t, byPath, expected)
	require.Equal(t, expected, byPath[expected].ExternalID)
	require.Empty(t, byPath[expected].CheckSum)
}
