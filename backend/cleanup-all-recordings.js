const mongoose = require('mongoose');
require('dotenv').config();

const RecordingSchema = new mongoose.Schema({
  projectId: mongoose.Schema.Types.ObjectId,
  name: String,
  duration: Number,
  thumbnail: String,
  tracks: [{
    id: String, name: String, type: String, url: String,
    duration: Number, status: String, speakerName: String,
  }],
  transcript: String,
  status: String,
}, { timestamps: true });

const ProjectSchema = new mongoose.Schema({
  userId: mongoose.Schema.Types.ObjectId,
  name: String, description: String, thumbnail: String,
  shareLink: String, sessionId: mongoose.Schema.Types.ObjectId,
  recordings: [mongoose.Schema.Types.ObjectId],
  edits: [mongoose.Schema.Types.ObjectId],
  exports: [mongoose.Schema.Types.ObjectId],
  lastViewedAt: Date,
}, { timestamps: true });

const Recording = mongoose.model('Recording', RecordingSchema);
const Project = mongoose.model('Project', ProjectSchema);

async function cleanupAllRecordings() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/opus');
    console.log('Connected to MongoDB');

    const count = await Recording.countDocuments();
    if (count === 0) {
      console.log('No recordings to delete');
      process.exit(0);
    }

    const deleteResult = await Recording.deleteMany({});
    const updateResult = await Project.updateMany({}, { $set: { recordings: [] } });

    console.log(`Deleted ${deleteResult.deletedCount} recordings`);
    console.log(`Updated ${updateResult.modifiedCount} projects`);
  } catch (error) {
    console.error('Error during cleanup:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
}

cleanupAllRecordings();
