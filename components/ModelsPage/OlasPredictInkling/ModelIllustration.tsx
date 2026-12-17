import { MODEL_NAME } from 'components/ModelsPage/OlasPredictInkling/constants';
import { ModelIllustrationScene } from 'components/ModelsPage/OlasPredictR1/ModelIllustration';

/** Fixed illustration content: one of the example forecasts below, not a live forecast. */
const QUESTION = 'West Virginia passes ballot measure banning noncitizens from voting?';
const PROBABILITY = 93;
const EVIDENCE = ['Supplied in the prompt'];

/** The connectors enter the pebble at its top and leave from its right side. */
const MODEL_ANCHORS = { in: { x: -5, y: -64 }, out: { x: 70, y: 0 } };

/** The other model pages' animated scene, with this model's coral logo in the middle. */
export const ModelIllustration = () => (
  <ModelIllustrationScene
    className="oi-inkling"
    modelName={MODEL_NAME}
    question={QUESTION}
    probability={PROBABILITY}
    toolLabel="Evidence"
    toolLines={EVIDENCE}
    modelShape="pebble"
    showModelName={false}
    modelAnchors={MODEL_ANCHORS}
  />
);
