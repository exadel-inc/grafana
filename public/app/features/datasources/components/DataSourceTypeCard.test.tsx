import { render, screen } from '@testing-library/react';

import { type DataSourcePluginMeta } from '@grafana/data';
import { getMockPlugin } from '@grafana/data/test';

import { DataSourceTypeCard } from './DataSourceTypeCard';

const renderCard = (links: Array<{ name: string; url: string }>) => {
  const plugin = getMockPlugin({ name: 'Graphite' }) as DataSourcePluginMeta;
  plugin.info.links = links;
  return render(<DataSourceTypeCard dataSourcePlugin={plugin} onClick={jest.fn()} />);
};

describe('DataSourceTypeCard', () => {
  it('links "Learn more" to the Documentation link regardless of link order', () => {
    renderCard([
      { name: 'Raise issue', url: 'https://github.com/grafana/grafana/issues/new' },
      { name: 'Documentation', url: 'https://grafana.com/docs/grafana/latest/datasources/graphite/' },
    ]);

    expect(screen.getByRole('link', { name: 'Graphite, learn more.' })).toHaveAttribute(
      'href',
      'https://grafana.com/docs/grafana/latest/datasources/graphite/?utm_source=grafana_add_ds'
    );
    expect(screen.getByText('Learn more')).toBeInTheDocument();
  });

  it('falls back to the first link when there is no Documentation link', () => {
    renderCard([{ name: 'Website', url: 'https://example.com/' }]);

    expect(screen.getByRole('link', { name: 'Graphite, learn more.' })).toHaveAttribute(
      'href',
      'https://example.com/?utm_source=grafana_add_ds'
    );
  });

  it('does not render "Learn more" without links', () => {
    renderCard([]);

    expect(screen.queryByRole('link', { name: 'Graphite, learn more.' })).not.toBeInTheDocument();
  });
});
