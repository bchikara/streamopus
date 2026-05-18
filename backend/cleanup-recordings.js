const mongoose = require('mongoose');
require('dotenv').config();

async function cleanupRecordings() {
  try {
    await mongoose.connect(process.env.MONGODB_URI || 'mongodb://localhost:27017/opus');
    console.log('Connected to MongoDB');

    const Recording = mongoose.model('Recording', new mongoose.Schema({}, { strict: false }));
    const Project = mongoose.model('Project', new mongoose.Schema({}, { strict: false }));

    const count = await Recording.countDocuments();
    const deleteResult = await Recording.deleteMany({});
    const updateResult = await Project.updateMany({}, { $set: { recordings: [] } });

    console.log(`Deleted ${deleteResult.deletedCount} of ${count} recordings`);
    console.log(`Cleared recording references from ${updateResult.modifiedCount} projects`);
    process.exit(0);
  } catch (error) {
    console.error('Error during cleanup:', error);
    process.exit(1);
  }
}

cleanupRecordings();
