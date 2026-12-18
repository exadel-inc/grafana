import { createDataFrame, FieldType, getPanelDataSummary } from '@grafana/data';

import { plugin } from './module';

const suggestionsSupplier = (plugin as unknown as { suggestionsSupplier: Function }).suggestionsSupplier;

describe('logs panel suggestions supplier', () => {
  it('suggests logs when a single frame has a time and a string field', () => {
    const dataSummary = getPanelDataSummary([
      createDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [1, 2] },
          { name: 'line', type: FieldType.string, values: ['a', 'b'] },
        ],
      }),
    ]);

    expect(suggestionsSupplier(dataSummary)).toEqual([{}]);
  });

  it('does not suggest logs when time and string fields are in different frames', () => {
    const dataSummary = getPanelDataSummary([
      createDataFrame({ fields: [{ name: 'time', type: FieldType.time, values: [1, 2] }] }),
      createDataFrame({ fields: [{ name: 'line', type: FieldType.string, values: ['a', 'b'] }] }),
    ]);

    expect(suggestionsSupplier(dataSummary)).toBeUndefined();
  });

  it('does not suggest logs when there is no time field', () => {
    const dataSummary = getPanelDataSummary([
      createDataFrame({
        fields: [
          { name: 'name', type: FieldType.string, values: ['react', 'vue'] },
          { name: 'stars', type: FieldType.number, values: [10, 20] },
        ],
      }),
    ]);

    expect(suggestionsSupplier(dataSummary)).toBeUndefined();
  });

  it('does not suggest logs when the frame has no rows', () => {
    const dataSummary = getPanelDataSummary([
      createDataFrame({
        fields: [
          { name: 'time', type: FieldType.time, values: [] },
          { name: 'line', type: FieldType.string, values: [] },
        ],
      }),
    ]);

    expect(suggestionsSupplier(dataSummary)).toBeUndefined();
  });
});
