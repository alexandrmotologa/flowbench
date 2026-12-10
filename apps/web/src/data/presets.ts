import type { GoldenDataset } from '@flowbench/runner';
import { parseWorkflow, type WorkflowGraph } from '@flowbench/workflow';

import ecommerceWorkflowRaw from '../../../../examples/ecommerce-refund/workflow.n8n.json';
import ecommerceDatasetRaw from '../../../../examples/ecommerce-refund/dataset.json';
import legalNdaWorkflowRaw from '../../../../examples/legal-nda/workflow.n8n.json';
import legalNdaLangGraphRaw from '../../../../examples/legal-nda/langgraph.json';
import legalNdaDatasetRaw from '../../../../examples/legal-nda/dataset.json';
import b2bSdrWorkflowRaw from '../../../../examples/b2b-sdr/workflow.n8n.json';
import b2bSdrDatasetRaw from '../../../../examples/b2b-sdr/dataset.json';

export interface WorkflowPreset {
  id: string;
  shortLabel: string;
  subtitle: string;
  workflow: WorkflowGraph;
  dataset: GoldenDataset;
  altLangGraph?: WorkflowGraph;
  isStructuralEstimate?: boolean;
}

export function loadBuiltinPresets(): WorkflowPreset[] {
  return [
    {
      id: 'ecommerce-refund',
      shortLabel: 'E-Commerce Refund',
      subtitle: '4-Node Fraud & Policy Triage',
      workflow: parseWorkflow(ecommerceWorkflowRaw),
      dataset: ecommerceDatasetRaw as unknown as GoldenDataset,
    },
    {
      id: 'legal-nda',
      shortLabel: 'Legal NDA Redline',
      subtitle: '5-Node Contract Escalation',
      workflow: parseWorkflow(legalNdaWorkflowRaw),
      altLangGraph: parseWorkflow(legalNdaLangGraphRaw),
      dataset: legalNdaDatasetRaw as unknown as GoldenDataset,
    },
    {
      id: 'b2b-sdr',
      shortLabel: 'B2B SDR Enrichment',
      subtitle: '4-Node ICP & Outreach Pipeline',
      workflow: parseWorkflow(b2bSdrWorkflowRaw),
      dataset: b2bSdrDatasetRaw as unknown as GoldenDataset,
    },
  ];
}
