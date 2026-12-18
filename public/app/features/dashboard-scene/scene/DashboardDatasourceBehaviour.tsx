import { type Unsubscribable } from 'rxjs';

import { LoadingState } from '@grafana/data';
import {
  type SceneDataState,
  SceneObjectBase,
  type SceneObject,
  type SceneObjectState,
  SceneQueryRunner,
  VizPanel,
} from '@grafana/scenes';
import { SHARED_DASHBOARD_QUERY } from 'app/plugins/datasource/dashboard/constants';
import { getSourceDataProvider } from 'app/plugins/datasource/dashboard/datasource';
import { type DashboardQuery } from 'app/plugins/datasource/dashboard/types';
import { MIXED_DATASOURCE_NAME } from 'app/plugins/datasource/mixed/MixedDataSource';

import { findVizPanelByKey } from '../utils/findVizPanel';
import { getQueryRunnerFor } from '../utils/getQueryRunnerFor';
import { getDashboardSceneFor, getLibraryPanelBehavior } from '../utils/utils';
import { getVizPanelKeyForPanelId } from '../utils/utils-panels';

import { type DashboardScene } from './DashboardScene';
import { type LibraryPanelBehaviorState } from './LibraryPanelBehavior';

interface DashboardDatasourceBehaviourState extends SceneObjectState {}

// Trailing-edge window (ms) used to coalesce chained dashboard-DS re-runs. When a
// chained source forwards fresh data under an unchanged requestId (see #126378),
// several forwards can arrive close together (e.g. a stale->fresh pair, or multiple
// sources settling near-simultaneously). Coalescing them into a single trailing
// re-run avoids re-processing/re-rendering the consumer panel once per forward. Only
// the chained-forward path is coalesced; normal completions (new requestId) and
// streaming keep re-running immediately.
const CHAINED_FORWARD_RERUN_COALESCE_MS = 100;

const isTerminal = (state?: LoadingState) => state === LoadingState.Done || state === LoadingState.Error;

export class DashboardDatasourceBehaviour extends SceneObjectBase<DashboardDatasourceBehaviourState> {
  private prevRequestIds: Map<number, string> = new Map();
  private coalescedRerunTimeout?: ReturnType<typeof setTimeout>;
  public constructor(state: DashboardDatasourceBehaviourState) {
    super(state);

    this.addActivationHandler(() => this._activationHandler());
  }

  private _activationHandler() {
    const queryRunner = this.parent;
    let dashboard: DashboardScene;

    if (!(queryRunner instanceof SceneQueryRunner)) {
      throw new Error('DashboardDatasourceBehaviour must be attached to a SceneQueryRunner');
    }

    try {
      dashboard = getDashboardSceneFor(queryRunner);
    } catch {
      return;
    }

    let cleanup: (() => void) | undefined;
    const subscribe = () => {
      cleanup?.();
      cleanup = this._handleQueries(queryRunner, dashboard, subscribe);
    };

    subscribe();

    // Queries decide which panels and which provider (raw or transformed) we observe.
    const queriesSub = queryRunner.subscribeToState((newState, prevState) => {
      if (newState.queries !== prevState.queries) {
        subscribe();
      }
    });

    return () => {
      queriesSub.unsubscribe();
      cleanup?.();
    };
  }

  /**
   * Handles dashboard datasource queries by tracking all referenced panels.
   * Supports single or multiple queries with library panels and transformers.
   */
  private _handleQueries(queryRunner: SceneQueryRunner, dashboard: DashboardScene, resubscribe: () => void) {
    if (!this.containsDashboardDSQueries(queryRunner)) {
      return;
    }

    /** Get all "Dashboard datasource" queries
     * panelId prop is the way we identify Dashboard datasource queries
     *   {
     *    datasource: { uid: "-- Dashboard --" },
     *    panelId: 12,  // ← Points to panel 12
     *    refId: "A"
     *   }
     */
    const dashboardQueries: DashboardQuery[] = queryRunner.state.queries.filter((query) => query.panelId !== undefined);

    if (dashboardQueries.length === 0) {
      return;
    }

    const subs: Unsubscribable[] = [];
    // A consumer can reference the same source raw and transformed, so subscribe once per provider.
    const subscribedProviders = new Set<SceneObject>();
    let shouldRunQueries = false;

    for (const { panelId, withTransforms } of dashboardQueries) {
      if (panelId === undefined) {
        continue;
      }

      const sourcePanel = findVizPanelByKey(dashboard, getVizPanelKeyForPanelId(panelId));

      if (!(sourcePanel instanceof VizPanel)) {
        continue;
      }

      // Check if the source panel is a library panel and wait for it to load
      const libraryPanelBehaviour = getLibraryPanelBehavior(sourcePanel);

      if (libraryPanelBehaviour && !libraryPanelBehaviour.state.isLoaded) {
        if (!subscribedProviders.has(libraryPanelBehaviour)) {
          subscribedProviders.add(libraryPanelBehaviour);
          subs.push(
            libraryPanelBehaviour.subscribeToState((newLibPanel) => {
              this.handleLibPanelStateUpdates(newLibPanel, queryRunner, sourcePanel, resubscribe);
            })
          );
        }
        continue; // Don't subscribe to the source until the library panel is loaded
      }

      const sourcePanelQueryRunner = getQueryRunnerFor(sourcePanel);

      if (!sourcePanelQueryRunner) {
        continue; // Skip panels without query runners instead of throwing
      }

      // Check if this panel's requestId changed since last activation
      const currentRequestId = sourcePanelQueryRunner.state.data?.request?.requestId;
      const prevRequestId = this.prevRequestIds.get(panelId);

      if (prevRequestId && currentRequestId && prevRequestId !== currentRequestId) {
        shouldRunQueries = true;
      }

      // Observe the same provider the datasource reads from, so raw consumers are not re-run by
      // transformation-only changes nor delayed by slow transformations.
      const sourceProvider = getSourceDataProvider(sourcePanel, withTransforms);

      if (!sourceProvider || subscribedProviders.has(sourceProvider)) {
        continue;
      }
      subscribedProviders.add(sourceProvider);

      // Only re-run if there's actually new data to process.
      // We trigger when:
      // 1. requestId changed (new query completed)
      // 2. isStreaming (continuous data updates)
      // 3. a terminal -> terminal (Done/Error) transition: a chained dashboard-DS
      //    source forwarded fresh data, or the source transformer reprocessed, under an
      //    unchanged requestId. A cancel (Loading -> Done) is excluded since oldState is
      //    not terminal.
      const onSourceDataChange = (newState: SceneDataState, oldState: SceneDataState) => {
        const newRequestId = newState.data?.request?.requestId;
        const oldRequestId = oldState.data?.request?.requestId;
        const hasNewRequest = newRequestId !== oldRequestId;
        const isStreaming = newState.data?.state === LoadingState.Streaming;
        const forwardedNewData = isTerminal(oldState.data?.state) && isTerminal(newState.data?.state);
        if (newState.data === oldState.data) {
          return;
        }
        if (hasNewRequest || isStreaming) {
          // Normal completion or streaming update: re-run immediately.
          // Cancel any pending coalesced re-run so a prior chained forward cannot
          // trigger a redundant second runQueries() after this one.
          this.cancelCoalescedRerun();
          queryRunner.runQueries();
        } else if (forwardedNewData) {
          // Chained dashboard-DS forward under an unchanged requestId. Coalesce
          // bursts of forwards into a single trailing re-run so the consumer
          // re-processes once against the final forwarded frame instead of once
          // per forward. runQueries() reads the source's latest data at fire time,
          // so the coalesced re-run still lands on the freshest frame.
          this.scheduleCoalescedRerun(queryRunner);
        }
      };

      subs.push(sourceProvider.subscribeToState(onSourceDataChange));
    }

    // If any panel's data changed since last activation, run queries
    if (shouldRunQueries) {
      queryRunner.runQueries();
    }

    // Return cleanup function that unsubscribes from ALL subscriptions
    return () => {
      // Cancel any pending coalesced re-run so it can't fire after deactivation.
      this.cancelCoalescedRerun();

      // Store all current requestIds before cleanup
      for (const { panelId } of dashboardQueries) {
        if (panelId === undefined) {
          continue;
        }

        const sourcePanel = findVizPanelByKey(dashboard, getVizPanelKeyForPanelId(panelId));

        if (!(sourcePanel instanceof VizPanel)) {
          continue;
        }

        const requestId = getQueryRunnerFor(sourcePanel)?.state.data?.request?.requestId;

        if (requestId) {
          this.prevRequestIds.set(panelId, requestId);
        }
      }

      subs.forEach((sub) => sub.unsubscribe());
    };
  }

  private cancelCoalescedRerun() {
    if (this.coalescedRerunTimeout !== undefined) {
      clearTimeout(this.coalescedRerunTimeout);
      this.coalescedRerunTimeout = undefined;
    }
  }

  private scheduleCoalescedRerun(queryRunner: SceneQueryRunner) {
    this.cancelCoalescedRerun();
    this.coalescedRerunTimeout = setTimeout(() => {
      this.coalescedRerunTimeout = undefined;
      queryRunner.runQueries();
    }, CHAINED_FORWARD_RERUN_COALESCE_MS);
  }

  private containsDashboardDSQueries(queryRunner: SceneQueryRunner): boolean {
    if (queryRunner.state.datasource?.uid === SHARED_DASHBOARD_QUERY) {
      return true;
    }

    return (
      queryRunner.state.datasource?.uid === MIXED_DATASOURCE_NAME &&
      queryRunner.state.queries.some((query) => query.datasource?.uid === SHARED_DASHBOARD_QUERY)
    );
  }

  private handleLibPanelStateUpdates(
    newLibPanel: LibraryPanelBehaviorState,
    dashboardDsQueryRunner: SceneQueryRunner,
    sourcePanel: VizPanel,
    resubscribe: () => void
  ) {
    if (newLibPanel && newLibPanel?.isLoaded) {
      const libPanelQueryRunner = getQueryRunnerFor(sourcePanel);

      if (!(libPanelQueryRunner instanceof SceneQueryRunner)) {
        throw new Error('Could not find SceneQueryRunner for library panel');
      }
      // Replace the pending library-panel subscription with one on the loaded panel's provider.
      resubscribe();
      dashboardDsQueryRunner.runQueries();
    }
  }
}
