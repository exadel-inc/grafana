package queryhistory

import (
	"context"
	"testing"

	"github.com/stretchr/testify/require"

	"github.com/grafana/grafana/pkg/components/simplejson"
	"github.com/grafana/grafana/pkg/infra/db"
	"github.com/grafana/grafana/pkg/util/testutil"
)

func TestIntegrationCreateQueryInQueryHistory(t *testing.T) {
	testutil.SkipIntegrationTestInShortMode(t)

	testScenario(t, "When users tries to create query in query history it should succeed", true, true,
		func(t *testing.T, sc scenarioContext) {
			command := CreateQueryInQueryHistoryCommand{
				DatasourceUID: "NCzh67i",
				Queries: simplejson.NewFromAny(map[string]any{
					"expr": "test",
				}),
			}
			sc.reqContext.Req.Body = mockRequestBody(command)
			permissionsMiddlewareCallback := sc.service.permissionsMiddleware(sc.service.createHandler, "Failed to create query history")

			resp := permissionsMiddlewareCallback(sc.reqContext)
			require.Equal(t, 200, resp.Status())
		})

	testScenario(t, "When users tries to create query in query history without permissions it should fail", true, false,
		func(t *testing.T, sc scenarioContext) {
			command := CreateQueryInQueryHistoryCommand{
				DatasourceUID: "NCzh67i",
				Queries: simplejson.NewFromAny(map[string]any{
					"expr": "test",
				}),
			}

			sc.reqContext.Req.Body = mockRequestBody(command)
			permissionsMiddlewareCallback := sc.service.permissionsMiddleware(sc.service.createHandler, "Failed to create query history")

			resp := permissionsMiddlewareCallback(sc.reqContext)
			require.Equal(t, 401, resp.Status())
		})

	testScenario(t, "When inserting query history details fails it should return an error and not store the query", true, true,
		func(t *testing.T, sc scenarioContext) {
			err := sc.sqlStore.WithDbSession(t.Context(), func(session *db.Session) error {
				_, err := session.Exec("ALTER TABLE query_history_details RENAME TO query_history_details_tmp")
				return err
			})
			require.NoError(t, err)
			t.Cleanup(func() {
				// t.Context() is already canceled when cleanup runs.
				err := sc.sqlStore.WithDbSession(context.WithoutCancel(t.Context()), func(session *db.Session) error {
					_, err := session.Exec("ALTER TABLE query_history_details_tmp RENAME TO query_history_details")
					return err
				})
				require.NoError(t, err)
			})

			command := CreateQueryInQueryHistoryCommand{
				DatasourceUID: testDsUID1,
				Queries: simplejson.NewFromAny([]any{
					map[string]any{"datasource": map[string]any{"uid": testDsUID1}},
				}),
			}
			_, err = sc.service.CreateQueryInQueryHistory(t.Context(), sc.reqContext.SignedInUser, command)
			require.Error(t, err)

			err = sc.sqlStore.WithDbSession(t.Context(), func(session *db.Session) error {
				count, err := session.Table("query_history").Count()
				require.NoError(t, err)
				require.Equal(t, int64(0), count)
				return err
			})
			require.NoError(t, err)
		})
}
