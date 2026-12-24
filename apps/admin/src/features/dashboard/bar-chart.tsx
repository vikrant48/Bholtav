'use client';

import { useState } from 'react';

export interface BarDatum {
  date: string;
  value: number;
}

/**
 * One series per chart (single hue, no legend): thin bars anchored to the baseline, a hover/focus
 * readout, and a "Show data" table for screen readers and exact values.
 */
export function BarChart({
  title,
  data,
  format = (value) => value.toLocaleString('en-IN'),
}: {
  title: string;
  data: readonly BarDatum[];
  format?: (value: number) => string;
}) {
  const [active, setActive] = useState<number | null>(null);
  const max = Math.max(1, ...data.map((datum) => datum.value));
  const total = data.reduce((sum, datum) => sum + datum.value, 0);
  const shown = active === null ? null : data[active];
  const first = data[0];
  const last = data[data.length - 1];

  return (
    <figure className="card" style={{ margin: 0 }}>
      <figcaption className="row" style={{ justifyContent: 'space-between' }}>
        <strong>{title}</strong>
        <span className="muted" aria-live="polite">
          {shown === undefined || shown === null
            ? `Total ${format(total)}`
            : `${shown.date}: ${format(shown.value)}`}
        </span>
      </figcaption>
      <div
        className="bars"
        role="img"
        aria-label={`${title}: total ${format(total)}, highest ${format(max)} per day`}
        onMouseLeave={() => {
          setActive(null);
        }}
      >
        {data.map((datum, index) => (
          <div
            key={datum.date}
            className="bar"
            title={`${datum.date}: ${format(datum.value)}`}
            style={{
              height: `${String(Math.max(datum.value === 0 ? 0 : 2, (datum.value / max) * 100))}%`,
              opacity: active === null || active === index ? 1 : 0.45,
            }}
            onMouseEnter={() => {
              setActive(index);
            }}
          />
        ))}
      </div>
      {first === undefined || last === undefined ? null : (
        <div className="bars-axis" aria-hidden="true">
          <span>{first.date}</span>
          <span>{last.date}</span>
        </div>
      )}
      <details>
        <summary className="muted">Show data</summary>
        <table className="table">
          <caption className="visually-hidden">{title} per day</caption>
          <thead>
            <tr>
              <th scope="col">Date</th>
              <th scope="col">{title}</th>
            </tr>
          </thead>
          <tbody>
            {data.map((datum) => (
              <tr key={datum.date}>
                <td>{datum.date}</td>
                <td>{format(datum.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </figure>
  );
}
