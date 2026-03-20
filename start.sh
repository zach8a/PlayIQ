#!/bin/bash

echo ""
echo "🏈 Starting PlayIQ Football Intelligence App..."
echo ""

# Check for Node.js
if ! command -v node &> /dev/null; then
  echo "❌ Node.js is not installed. Please install it from https://nodejs.org"
  exit 1
fi

# Navigate to backend directory
cd "$(dirname "$0")/backend"

# Install dependencies if needed
if [ ! -d "node_modules" ]; then
  echo "📦 Installing dependencies..."
  npm install
  echo ""
fi

echo "🚀 Starting server on http://localhost:3001"
echo "   Press Ctrl+C to stop"
echo ""

node server.js
