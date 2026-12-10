import React from 'react';
import { FlowOptimizer } from '@flowbench/optimizer';
import { WorkflowRunner } from '@flowbench/runner';
import { FlowbenchStudio } from '../components/FlowbenchStudio';
import { loadBuiltinPresets } from '../data/presets';

export default async function HomePage() {
  const presets = loadBuiltinPresets();
  const initialPreset = presets[0]!;
  const runner = new WorkflowRunner();
  const optimizer = new FlowOptimizer();

  const initialOptimization = await optimizer.optimize(
    initialPreset.workflow,
    initialPreset.dataset,
    runner,
    {
      minAccuracy: 0.98,
      monthlyRuns: 100_000,
      beamBudget: 24,
    },
  );

  return (
    <FlowbenchStudio
      builtinPresets={presets}
      initialOptimization={initialOptimization}
    />
  );
}
