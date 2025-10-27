import { userTypeDefs } from './user';
import { sessionTypeDefs } from './session';
import { projectTypeDefs } from './project';
import { transcriptTypeDefs } from './transcript';
import { backgroundTypeDefs } from './background';
import { uploadTypeDefs } from './upload';
import { aiVoiceTypeDefs } from '../../schemas/aiVoiceSchema';

export const typeDefs = [userTypeDefs, sessionTypeDefs, projectTypeDefs, transcriptTypeDefs, backgroundTypeDefs, uploadTypeDefs, aiVoiceTypeDefs];
