const mongoose = require('mongoose');
require('dotenv').config();

// Define Recording schema
const RecordingSchema = new mongoose.Schema({
  projectId: mongoose.Schema.Types.ObjectId,
  name: String,
  duration: Number,
  thumbnail: String,
  tracks: [{
    id: String,
    name: String,
    type: String,
    url: String,
    duration: Number,
    status: String,
    speakerName: String,
  }],
  transcript: String,
  status: String,
}, { timestamps: true });

const Recording = mongoose.model('Recording', RecordingSchema);

// Define Project schema
const ProjectSchema = new mongoose.Schema({
  userId: mongoose.Schema.Types.ObjectId,
  name: String,
  description: String,
  thumbnail: String,
  shareLink: String,
  sessionId: mongoose.Schema.Types.ObjectId,
  recordings: [mongoose.Schema.Types.ObjectId],
  edits: [mongoose.Schema.Types.ObjectId],
  exports: [mongoose.Schema.Types.ObjectId],
  lastViewedAt: Date,
}, { timestamps: true });

const Project = mongoose.model('Project', ProjectSchema);

async function cleanupAllRecordings() {
  try {
    console.log('🔌 Connecting to MongoDB...');
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/opus');
    console.log('✅ Connected to MongoDB');

    // Get all recordings count
    const recordingsCount = await Recording.countDocuments();
    console.log(`\n📊 Found ${recordingsCount} recordings to delete`);

    if (recordingsCount === 0) {
      console.log('✅ No recordings to delete');
      process.exit(0);
    }

    // Delete all recordings
    console.log('\n🗑️  Deleting all recordings...');
    const deleteResult = await Recording.deleteMany({});
    console.log(`✅ Deleted ${deleteResult.deletedCount} recordings`);

    // Clear recordings array from all projects
    console.log('\n🔄 Clearing recordings from all projects...');
    const updateResult = await Project.updateMany(
      {},
      { $set: { recordings: [] } }
    );
    console.log(`✅ Updated ${updateResult.modifiedCount} projects`);

    console.log('\n✨ Cleanup complete!');
    console.log('📋 Summary:');
    console.log(`   - Recordings deleted: ${deleteResult.deletedCount}`);
    console.log(`   - Projects updated: ${updateResult.modifiedCount}`);

  } catch (error) {
    console.error('❌ Error during cleanup:', error);
    process.exit(1);
  } finally {
    await mongoose.disconnect();
    console.log('\n🔌 Disconnected from MongoDB');
    process.exit(0);
  }
}

cleanupAllRecordings();
