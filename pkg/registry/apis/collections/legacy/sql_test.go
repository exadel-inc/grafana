package legacy

import (
	"testing"
	"time"

	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/infra/db"
	"github.com/grafana/grafana/pkg/storage/legacysql"
	"github.com/grafana/grafana/pkg/util/testutil"
)

func TestIntegrationGetDashboardStarsNullUpdated(t *testing.T) {
	testutil.SkipIntegrationTestInShortMode(t)

	store := db.NewTestStore(t)
	engine := store.GetEngine()
	now := time.Now().UTC().Format("2006-01-02 15:04:05")

	_, err := engine.Exec(`INSERT INTO `+store.GetDialect().Quote("user")+` (id, uid, login, email, org_id, version, is_admin, created, updated)
		VALUES (2, 'user-2', 'user2', 'user2@example.com', 1, 0, false, ?, ?)`, now, now)
	require.NoError(t, err)
	_, err = engine.Exec(`INSERT INTO star (user_id, dashboard_id, dashboard_uid, org_id, updated) VALUES (2, 1, 'dash-null', 1, NULL)`)
	require.NoError(t, err)
	_, err = engine.Exec(`INSERT INTO star (user_id, dashboard_id, dashboard_uid, org_id, updated) VALUES (2, 2, 'dash-set', 1, ?)`, now)
	require.NoError(t, err)

	stars, _, err := NewLegacySQL(legacysql.NewDatabaseProvider(store)).getDashboardStars(t.Context(), 1, "user-2")
	require.NoError(t, err)
	require.Len(t, stars, 1)
	require.ElementsMatch(t, []string{"dash-null", "dash-set"}, stars[0].Dashboards)
}
