import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';

import { NamespaceContext } from './contexts';
import { WrappedPlugins, withSubPath } from './plugins';

function Input({ value, onChange }: { value?: string; onChange: (value: string) => void }) {
  return <input aria-label="Namespace" value={value ?? ''} onChange={(event) => onChange(event.target.value)} />;
}

const NamespaceForm = WrappedPlugins().wrapComponents.JsonSchemaForm(Input);

function Form({ namespace, initialValue }: { namespace?: string; initialValue?: string }) {
  const [value, onChange] = useState(initialValue);
  return (
    <NamespaceContext.Provider value={namespace}>
      <NamespaceForm description="namespace" required disabled={false} value={value} onChange={onChange} />
    </NamespaceContext.Provider>
  );
}

it.each([undefined, '', 'default'])(
  'initializes namespace from settings when the initial value is %s',
  async (initialValue) => {
    render(<Form namespace="stacks-31701" initialValue={initialValue} />);

    await waitFor(() => expect(screen.getByRole('textbox', { name: 'Namespace' })).toHaveValue('stacks-31701'));
  }
);

it('replaces the generic default when settings arrive after the form mounts', async () => {
  const { rerender } = render(<Form initialValue="default" />);
  expect(screen.getByRole('textbox', { name: 'Namespace' })).toHaveValue('default');

  rerender(<Form namespace="stacks-31701" initialValue="default" />);

  await waitFor(() => expect(screen.getByRole('textbox', { name: 'Namespace' })).toHaveValue('stacks-31701'));
});

it('preserves an existing custom namespace', () => {
  render(<Form namespace="stacks-31701" initialValue="custom-namespace" />);

  expect(screen.getByRole('textbox', { name: 'Namespace' })).toHaveValue('custom-namespace');
});

it('allows the user to clear the namespace and enter default after initialization', async () => {
  const user = userEvent.setup();
  render(<Form namespace="stacks-31701" initialValue="default" />);
  const input = screen.getByRole('textbox', { name: 'Namespace' });
  await waitFor(() => expect(input).toHaveValue('stacks-31701'));

  await user.clear(input);
  expect(input).toHaveValue('');

  await user.type(input, 'default');
  expect(input).toHaveValue('default');
});

describe('withSubPath', () => {
  it('prefixes the OpenAPI v2 basePath with the sub-path', () => {
    expect(withSubPath({ swagger: '2.0', basePath: '/api' }, '/grafana/')).toMatchObject({ basePath: '/grafana/api' });
  });

  it('prefixes relative OpenAPI v3 servers and keeps absolute ones', () => {
    const spec = { openapi: '3.0.0', servers: [{ url: '/api' }, { url: 'https://example.com/api' }] };
    expect(withSubPath(spec, '/grafana/').servers).toEqual([
      { url: '/grafana/api' },
      { url: 'https://example.com/api' },
    ]);
  });

  it('adds the sub-path as the server of an OpenAPI v3 spec without servers', () => {
    expect(withSubPath({ openapi: '3.0.0' }, '/grafana/').servers).toEqual([{ url: '/grafana/' }]);
  });

  it('leaves the paths unchanged when served from the root', () => {
    expect(withSubPath({ swagger: '2.0', basePath: '/api' }, '/')).toMatchObject({ basePath: '/api' });
    expect(withSubPath({ openapi: '3.0.0', servers: [{ url: '/api' }] }, '/').servers).toEqual([{ url: '/api' }]);
  });
});
