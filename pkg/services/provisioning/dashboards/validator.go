package dashboards

import (
	"context"
	"time"

	"github.com/grafana/grafana/pkg/infra/log"
	"github.com/grafana/grafana/pkg/infra/metrics"
)

type duplicate struct {
	Sum             uint8
	InvolvedReaders map[string]struct{}
}

func newDuplicate() *duplicate {
	return &duplicate{InvolvedReaders: make(map[string]struct{})}
}

type duplicateEntries struct {
	Titles map[dashboardIdentity]*duplicate
	UIDs   map[string]*duplicate
}

type duplicateValidator struct {
	logger  log.Logger
	readers []*FileReader
}

func newDuplicateValidator(logger log.Logger, readers []*FileReader) duplicateValidator {
	return duplicateValidator{logger: logger, readers: readers}
}

func (c *duplicateValidator) getDuplicates() map[int64]duplicateEntries {
	duplicatesByOrg := map[int64]duplicateEntries{}

	for _, reader := range c.readers {
		readerName := reader.Cfg.Name
		orgID := reader.Cfg.OrgID
		tracker := reader.getUsageTracker()

		if _, exists := duplicatesByOrg[orgID]; !exists {
			duplicatesByOrg[orgID] = duplicateEntries{
				Titles: make(map[dashboardIdentity]*duplicate),
				UIDs:   make(map[string]*duplicate),
			}
		}

		for uid, times := range tracker.uidUsage {
			if _, ok := duplicatesByOrg[orgID].UIDs[uid]; !ok {
				duplicatesByOrg[orgID].UIDs[uid] = newDuplicate()
			}
			duplicatesByOrg[orgID].UIDs[uid].Sum += times
			duplicatesByOrg[orgID].UIDs[uid].InvolvedReaders[readerName] = struct{}{}
		}

		for id, times := range tracker.titleUsage {
			if _, ok := duplicatesByOrg[orgID].Titles[id]; !ok {
				duplicatesByOrg[orgID].Titles[id] = newDuplicate()
			}
			duplicatesByOrg[orgID].Titles[id].Sum += times
			duplicatesByOrg[orgID].Titles[id].InvolvedReaders[readerName] = struct{}{}
		}
	}

	return duplicatesByOrg
}

func (c *duplicateValidator) logWarnings(duplicatesByOrg map[int64]duplicateEntries) {
	for orgID, duplicates := range duplicatesByOrg {
		for uid, usage := range duplicates.UIDs {
			if usage.Sum > 1 {
				c.logger.Warn("the same UID is used more than once", "orgId", orgID, "uid", uid, "times", usage.Sum, "providers",
					keysToSlice(usage.InvolvedReaders))
			}
		}

		for id, usage := range duplicates.Titles {
			if usage.Sum > 1 {
				metrics.MFolderIDsServiceCount.WithLabelValues(metrics.Provisioning).Inc()
				// nolint:staticcheck
				c.logger.Warn("dashboard title is not unique in folder", "orgId", orgID, "title", id.title, "folderID", id.folderID, "times",
					usage.Sum, "providers", keysToSlice(usage.InvolvedReaders))
			}
		}
	}
}

// restrictDuplicates makes each reader skip only the dashboards whose UID or title is duplicated,
// so a single collision does not block provisioning of the reader's other dashboards.
func (c *duplicateValidator) restrictDuplicates(duplicatesByOrg map[int64]duplicateEntries) {
	for _, reader := range c.readers {
		reader.setDuplicates(duplicatesByOrg[reader.Cfg.OrgID])
	}
}

func (c *duplicateValidator) Run(ctx context.Context) {
	ticker := time.NewTicker(30 * time.Second)
	for {
		select {
		case <-ticker.C:
			c.validate()
		case <-ctx.Done():
			return
		}
	}
}

func (c *duplicateValidator) validate() {
	duplicates := c.getDuplicates()

	c.logWarnings(duplicates)
	c.restrictDuplicates(duplicates)
}

func keysToSlice(data map[string]struct{}) []string {
	entries := make([]string, 0, len(data))

	for entry := range data {
		entries = append(entries, entry)
	}

	return entries
}
