const mongoose = require('mongoose');
require('dotenv').config();

async function cleanupRecordings() {
  try {
    // Connect to MongoDB
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/opus');
    console.log('\n✅ Connected to MongoDB');

    // Define schemas temporarily
    const Recording = mongoose.model('Recording', new mongoose.Schema({}, { strict: false }));
    const Project = mongoose.model('Project', new mongoose.Schema({}, { strict: false }));

    // Get count before deletion
    const recordingCount = await Recording.countDocuments();
    console.log(`\n📊 Found ${recordingCount} recordings to delete`);

    // Delete all recordings
    const deleteResult = await Recording.deleteMany({});
    console.log(`✅ Deleted ${deleteResult.deletedCount} recordings`);

    // Clear recording references from all projects
    const updateResult = await Project.updateMany(
      {},
      { $set: { recordings: [] } }
    );
    console.log(`✅ Cleared recording references from ${updateResult.modifiedCount} projects`);

    console.log('\n✅ Cleanup completed successfully!\n');

    process.exit(0);
  } catch (error) {
    console.error('\n❌ Error during cleanup:', error);
    process.exit(1);
  }
}

cleanupRecordings();
