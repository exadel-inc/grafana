import { type DataFrame, FieldType } from '@grafana/data';

/**
 * Returns the first frame whose time field contains a null value, or undefined
 * when every frame's time field is fully populated. The Data Plane timeseries
 * spec requires non-null timestamps; a null time cell would otherwise reach
 * consumers like zoom-to-data, which propagate it into range parsing and crash.
 *
 * Run this against the OUTPUT of frame-preparation helpers so frames that are
 * about to be rendered are the ones being vetted.
 */
export function findFrameWithNullTimeValue(frames: DataFrame[]): DataFrame | undefined {
  return frames.find((frame) => {
    const timeField = frame.fields.find((field) => field.type === FieldType.time);
    return timeField != null && timeField.values.some((v) => v == null);
  });
}

/**
 * Returns the first frame whose time field is not sorted ascending, or undefined.
 * Gap detection (e.g. "Disconnect values") walks timestamps in order, so unsorted
 * input produces spurious gaps even though the rendered points are sorted later.
 */
export function findFrameWithUnsortedTime(frames: DataFrame[]): DataFrame | undefined {
  return frames.find((frame) => {
    const values = frame.fields.find((field) => field.type === FieldType.time)?.values;
    return values?.some((v, i) => i > 0 && v < values[i - 1]);
  });
}
